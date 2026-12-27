/** Vínculo, consulta, configuração e comandos de dispositivos. */
import { randomToken, safeEqualHex, sha256Hex } from '../auth/crypto.js';
import { claimProof } from '../auth/claimProof.js';
import { topics } from '../broker/port.js';
import {
  defaultDeviceConfig,
  validateDeviceConfig,
  type DeviceConfig,
} from '../domain/contracts.js';
import { round1, volumeLiters } from '../domain/level.js';
import { withTx } from '../db/pool.js';
import { HttpError, type Ctx } from './context.js';

export const DEVICE_ID_RE = /^[a-z0-9]+_[0-9a-f]{12}$/;
const FW_RE = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;

// ---------------------------------------------------------------------------
// Vínculo (claim)

export async function issueClaimToken(
  ctx: Ctx,
  userId: string,
): Promise<{ claim_token: string; expires_at: string }> {
  const token = randomToken(24);
  const expires = new Date(ctx.now() + ctx.config.claimTokenTtlMin * 60_000);
  // Limpeza oportunista de tokens vencidos do usuário.
  await ctx.db.query('DELETE FROM claim_tokens WHERE user_id = $1 AND expires_at < $2', [
    userId,
    new Date(ctx.now()),
  ]);
  await ctx.db.query('INSERT INTO claim_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    sha256Hex(token),
    userId,
    expires,
  ]);
  return { claim_token: token, expires_at: expires.toISOString() };
}

/**
 * O dispositivo troca o claim_token por credenciais permanentes.
 *
 * Exige a prova de posse (auth/claimProof.ts) e nunca tira o aparelho de outra
 * conta: o dono atual precisa desvincular antes. Nenhum erro consome o token.
 *
 * O mesmo aparelho pode repetir o pedido com o mesmo token enquanto ele não
 * expira (a resposta pode ter se perdido): recebe um segredo novo.
 *
 * A credencial MQTT é criada antes do COMMIT: se o broker falhar, nada é
 * gravado e o token continua válido para nova tentativa do firmware.
 */
export async function claimDevice(
  ctx: Ctx,
  input: { device_id: string; claim_token: string; fw_version: string; proof: string },
): Promise<{ device_secret: string; mqtt_uri: string }> {
  if (!DEVICE_ID_RE.test(input.device_id)) throw new HttpError(400, 'INVALID_DEVICE_ID');
  if (!FW_RE.test(input.fw_version)) throw new HttpError(400, 'INVALID_FW_VERSION');

  const secret = randomToken(32);
  const tokenHash = sha256Hex(input.claim_token);
  await withTx(ctx.db, async (c) => {
    const t = await c.query<{ user_id: string; expires_at: Date; used_at: Date | null; used_by_device: string | null }>(
      'SELECT user_id, expires_at, used_at, used_by_device FROM claim_tokens WHERE token_hash = $1 FOR UPDATE',
      [tokenHash],
    );
    const tok = t.rows[0];
    if (!tok) throw new HttpError(401, 'INVALID_CLAIM_TOKEN');
    if (tok.expires_at.getTime() < ctx.now()) throw new HttpError(410, 'CLAIM_TOKEN_EXPIRED');

    // Aparelho não registrado e prova errada dão a mesma resposta.
    const id = await c.query<{ claim_key: Buffer }>('SELECT claim_key FROM device_identities WHERE device_id = $1', [
      input.device_id,
    ]);
    const key = id.rows[0]?.claim_key;
    if (!key || !safeEqualHex(input.proof, claimProof(key, input.device_id, input.claim_token))) {
      ctx.log.warn({ device_id: input.device_id, registered: Boolean(key) }, 'vínculo recusado: prova de posse inválida');
      throw new HttpError(403, 'INVALID_DEVICE_PROOF');
    }

    const prev = await c.query<{ owner_id: string | null }>(
      'SELECT owner_id FROM devices WHERE device_id = $1 FOR UPDATE',
      [input.device_id],
    );
    const prevOwner = prev.rows[0]?.owner_id ?? null;
    if (tok.used_at && (tok.used_by_device !== input.device_id || prevOwner !== tok.user_id)) {
      throw new HttpError(410, 'CLAIM_TOKEN_EXPIRED');
    }
    if (prevOwner !== null && prevOwner !== tok.user_id) throw new HttpError(409, 'DEVICE_ALREADY_CLAIMED');

    await c.query('UPDATE claim_tokens SET used_at = now(), used_by_device = $2 WHERE token_hash = $1', [
      tokenHash,
      input.device_id,
    ]);

    // Linha sem dono (a conta anterior foi apagada): não herda os dados dela.
    if (prev.rows.length > 0 && prevOwner === null) {
      await c.query('DELETE FROM devices WHERE device_id = $1', [input.device_id]);
    }

    // Dois primeiros vínculos simultâneos do mesmo aparelho: o WHERE impede
    // que o segundo tome a linha que o primeiro acabou de criar.
    const up = await c.query(
      `INSERT INTO devices (device_id, owner_id, secret_hash, fw_version, claimed_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (device_id) DO UPDATE SET
         secret_hash = EXCLUDED.secret_hash, fw_version = EXCLUDED.fw_version, claimed_at = now()
       WHERE devices.owner_id = EXCLUDED.owner_id`,
      [input.device_id, tok.user_id, sha256Hex(secret), input.fw_version],
    );
    if (up.rowCount === 0) throw new HttpError(409, 'DEVICE_ALREADY_CLAIMED');

    const cfg = defaultDeviceConfig();
    await c.query(
      `INSERT INTO device_configs (device_id, version, config) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [input.device_id, cfg.config_version, JSON.stringify(cfg)],
    );
    await ctx.broker.upsertDeviceCredentials(input.device_id, secret);
  });

  await publishConfig(ctx, input.device_id);
  ctx.log.info({ device_id: input.device_id }, 'dispositivo vinculado');
  return { device_secret: secret, mqtt_uri: ctx.config.deviceMqttUri };
}

/**
 * Publica a config vigente, retida: o dispositivo a recebe ao (re)conectar.
 * A linha fica travada durante a publicação para que duas publicações
 * simultâneas nunca deixem retida uma versão antiga. Se o broker falhar,
 * published_version fica para trás e republishPendingConfigs tenta de novo.
 */
export async function publishConfig(ctx: Ctx, deviceId: string): Promise<boolean> {
  try {
    await withTx(ctx.db, async (c) => {
      const r = await c.query<{ version: number; config: DeviceConfig }>(
        'SELECT version, config FROM device_configs WHERE device_id = $1 FOR UPDATE',
        [deviceId],
      );
      const cur = r.rows[0];
      if (!cur) return;
      await ctx.broker.publish(topics.config(deviceId), JSON.stringify(cur.config), { qos: 1, retain: true });
      await c.query('UPDATE device_configs SET published_version = $2 WHERE device_id = $1', [deviceId, cur.version]);
    });
    return true;
  } catch (err) {
    ctx.log.error({ err, device_id: deviceId }, 'falha ao publicar config');
    return false;
  }
}

/** Job: reenvia as configs que não chegaram ao broker. Para na primeira falha. */
export async function republishPendingConfigs(ctx: Ctx): Promise<number> {
  const r = await ctx.db.query<{ device_id: string }>(
    'SELECT device_id FROM device_configs WHERE published_version IS DISTINCT FROM version ORDER BY updated_at LIMIT 500',
  );
  let n = 0;
  for (const { device_id } of r.rows) {
    if (!(await publishConfig(ctx, device_id))) break;
    n++;
  }
  return n;
}

/** HTTP Basic do dispositivo (device_id:device_secret). */
export async function authenticateDevice(ctx: Ctx, authorization: string | undefined): Promise<string> {
  const m = /^Basic\s+(.+)$/i.exec(authorization ?? '');
  if (!m) throw new HttpError(401, 'UNAUTHORIZED');
  const decoded = Buffer.from(m[1]!, 'base64').toString('utf8');
  const sep = decoded.indexOf(':');
  const deviceId = decoded.slice(0, sep);
  const secret = decoded.slice(sep + 1);
  if (sep < 1 || !DEVICE_ID_RE.test(deviceId)) throw new HttpError(401, 'UNAUTHORIZED');
  const r = await ctx.db.query<{ secret_hash: string | null }>(
    'SELECT secret_hash FROM devices WHERE device_id = $1 AND owner_id IS NOT NULL',
    [deviceId],
  );
  const h = r.rows[0]?.secret_hash;
  if (!h || !safeEqualHex(h, sha256Hex(secret))) throw new HttpError(401, 'UNAUTHORIZED');
  return deviceId;
}

// ---------------------------------------------------------------------------
// Consulta

interface DeviceRow {
  device_id: string;
  name: string;
  fw_version: string | null;
  connection_state: string;
  last_seen_at: Date | null;
  last_reading_at: Date | null;
  last_level_pct: number | null;
  last_distance_mm: number | null;
  last_sensor_status: string | null;
  last_rssi: number | null;
  config: DeviceConfig | null;
  version: number | null;
  acked_version: number | null;
  ack_error: string | null;
}

const DEVICE_SELECT = `
  SELECT d.device_id, d.name, d.fw_version, d.connection_state, d.last_seen_at,
         d.last_reading_at, d.last_level_pct, d.last_distance_mm, d.last_sensor_status,
         d.last_rssi, c.config, c.version, c.acked_version, c.ack_error
  FROM devices d LEFT JOIN device_configs c USING (device_id)`;

function toSummary(ctx: Ctx, d: DeviceRow) {
  const fresh =
    d.last_seen_at !== null && ctx.now() - d.last_seen_at.getTime() <= ctx.config.offlineAfterMin * 60_000;
  const volume =
    d.config && d.last_distance_mm !== null && d.last_sensor_status === 'OK'
      ? volumeLiters(d.config.calibration, d.config.geometry, d.last_distance_mm)
      : null;
  return {
    device_id: d.device_id,
    name: d.name,
    fw_version: d.fw_version ?? undefined,
    online: d.connection_state === 'online' && fresh,
    connection_state: d.connection_state,
    last_seen_at: d.last_seen_at?.toISOString() ?? null,
    last_reading_at: d.last_reading_at?.toISOString() ?? null,
    rssi: d.last_rssi,
    sensor_status: d.last_sensor_status,
    level_pct: d.last_level_pct,
    volume_l: volume === null ? null : round1(volume),
    config_version: d.version,
    config_acked_version: d.acked_version,
    config_error: d.ack_error,
  };
}

export type DeviceSummary = ReturnType<typeof toSummary>;

export async function listDevices(ctx: Ctx, userId: string): Promise<DeviceSummary[]> {
  const r = await ctx.db.query<DeviceRow>(`${DEVICE_SELECT} WHERE d.owner_id = $1 ORDER BY d.claimed_at`, [
    userId,
  ]);
  return r.rows.map((d) => toSummary(ctx, d));
}

/** Garante que o dispositivo é do usuário (404 caso contrário, sem vazar existência). */
export async function assertOwner(ctx: Ctx, userId: string, deviceId: string): Promise<void> {
  const r = await ctx.db.query('SELECT 1 FROM devices WHERE device_id = $1 AND owner_id = $2', [
    deviceId,
    userId,
  ]);
  if (r.rowCount === 0) throw new HttpError(404, 'DEVICE_NOT_FOUND');
}

export async function getDevice(ctx: Ctx, userId: string, deviceId: string): Promise<DeviceSummary> {
  const r = await ctx.db.query<DeviceRow>(`${DEVICE_SELECT} WHERE d.device_id = $1 AND d.owner_id = $2`, [
    deviceId,
    userId,
  ]);
  const d = r.rows[0];
  if (!d) throw new HttpError(404, 'DEVICE_NOT_FOUND');
  return toSummary(ctx, d);
}

export async function renameDevice(ctx: Ctx, userId: string, deviceId: string, name: string) {
  const clean = name.trim();
  if (clean.length < 1 || clean.length > 60) throw new HttpError(422, 'INVALID_NAME');
  const r = await ctx.db.query('UPDATE devices SET name = $3 WHERE device_id = $1 AND owner_id = $2', [
    deviceId,
    userId,
    clean,
  ]);
  if (r.rowCount === 0) throw new HttpError(404, 'DEVICE_NOT_FOUND');
  return getDevice(ctx, userId, deviceId);
}

/** Desvincula: apaga dados e revoga a credencial MQTT. */
export async function unclaimDevice(ctx: Ctx, userId: string, deviceId: string): Promise<void> {
  await assertOwner(ctx, userId, deviceId);
  await releaseDevice(ctx, deviceId, userId);
}

/** Libera o aparelho para outro vínculo. Sem `ownerId`, é uma operação de suporte. */
export async function releaseDevice(
  ctx: Pick<Ctx, 'db' | 'broker'> & { log: Pick<Ctx['log'], 'warn'> },
  deviceId: string,
  ownerId?: string,
): Promise<void> {
  await withTx(ctx.db, async (c) => {
    const r = await c.query('DELETE FROM devices WHERE device_id = $1 AND ($2::uuid IS NULL OR owner_id = $2)', [
      deviceId,
      ownerId ?? null,
    ]);
    if (r.rowCount === 0) throw new HttpError(404, 'DEVICE_NOT_FOUND');
    await ctx.broker.removeDevice(deviceId);
  });
  try {
    await ctx.broker.publish(topics.config(deviceId), '', { qos: 1, retain: true });
    await ctx.broker.publish(topics.status(deviceId), '', { qos: 1, retain: true });
  } catch (err) {
    ctx.log.warn({ err, device_id: deviceId }, 'falha ao limpar mensagens retidas');
  }
}

// ---------------------------------------------------------------------------
// Configuração

export async function getConfig(ctx: Ctx, userId: string, deviceId: string): Promise<DeviceConfig> {
  await assertOwner(ctx, userId, deviceId);
  const r = await ctx.db.query<{ config: DeviceConfig }>('SELECT config FROM device_configs WHERE device_id = $1', [
    deviceId,
  ]);
  const cfg = r.rows[0]?.config;
  if (!cfg) throw new HttpError(404, 'CONFIG_NOT_FOUND');
  return cfg;
}

/**
 * Substitui a configuração. `config_version` no corpo deve ser a versão
 * atual (concorrência otimista: 409 se outro aparelho salvou antes).
 */
export async function putConfig(
  ctx: Ctx,
  userId: string,
  deviceId: string,
  body: unknown,
): Promise<DeviceConfig> {
  const v = validateDeviceConfig(body);
  if (!v.ok || !v.value) throw new HttpError(422, 'INVALID_CONFIG', 'configuração inválida', v.errors);
  await assertOwner(ctx, userId, deviceId);

  const saved = await withTx(ctx.db, async (c) => {
    const r = await c.query<{ version: number }>(
      'SELECT version FROM device_configs WHERE device_id = $1 FOR UPDATE',
      [deviceId],
    );
    const cur = r.rows[0];
    if (!cur) throw new HttpError(404, 'CONFIG_NOT_FOUND');
    if (v.value!.config_version !== cur.version) {
      throw new HttpError(409, 'CONFIG_VERSION_CONFLICT', `versão atual é ${cur.version}`);
    }
    const next: DeviceConfig = { ...v.value!, config_version: cur.version + 1 };
    await c.query(
      `UPDATE device_configs SET version = $2, config = $3, acked_version = NULL, ack_error = NULL,
         updated_at = now() WHERE device_id = $1`,
      [deviceId, next.config_version, JSON.stringify(next)],
    );
    return next;
  });
  await publishConfig(ctx, deviceId);
  return saved;
}

// ---------------------------------------------------------------------------
// Comandos

export const COMMANDS = ['reboot', 'measure_now', 'ota_check'] as const;
export type Command = (typeof COMMANDS)[number];

export async function sendCommand(
  ctx: Ctx,
  userId: string,
  deviceId: string,
  cmd: string,
): Promise<{ id: string; cmd: Command }> {
  if (!(COMMANDS as readonly string[]).includes(cmd)) throw new HttpError(422, 'UNKNOWN_COMMAND');
  const d = await getDevice(ctx, userId, deviceId);
  // Sem sessão persistente: comando a um aparelho offline se perderia (ou,
  // pior, chegaria horas depois). Melhor recusar de forma explícita.
  if (!d.online) throw new HttpError(409, 'DEVICE_OFFLINE');
  const id = randomToken(9);
  await ctx.broker.publish(topics.cmd(deviceId), JSON.stringify({ id, cmd }), { qos: 1, retain: false });
  return { id, cmd: cmd as Command };
}

// ---------------------------------------------------------------------------
// Histórico

const RESOLUTIONS = { '15m': '15 minutes', '1h': '1 hour', '1d': '1 day' } as const;
const MAX_POINTS = 5000;

export async function telemetryHistory(
  ctx: Ctx,
  userId: string,
  deviceId: string,
  q: { from?: string; to?: string; resolution?: string },
) {
  const from = new Date(q.from ?? '');
  const to = new Date(q.to ?? '');
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
    throw new HttpError(400, 'INVALID_RANGE');
  }
  const resolution = q.resolution ?? '1h';
  const spanMs = to.getTime() - from.getTime();
  if (resolution === 'raw' && spanMs > 48 * 3600_000) throw new HttpError(400, 'RANGE_TOO_LARGE_FOR_RAW');
  if (resolution !== 'raw' && !(resolution in RESOLUTIONS)) throw new HttpError(400, 'INVALID_RESOLUTION');
  if (spanMs > 400 * 86400_000) throw new HttpError(400, 'RANGE_TOO_LARGE');

  await assertOwner(ctx, userId, deviceId);
  const cfgRow = await ctx.db.query<{ config: DeviceConfig }>(
    'SELECT config FROM device_configs WHERE device_id = $1',
    [deviceId],
  );
  const cfg = cfgRow.rows[0]?.config;
  const vol = (d: number | null): number | null => {
    if (!cfg || d === null) return null;
    const v = volumeLiters(cfg.calibration, cfg.geometry, d);
    return v === null ? null : round1(v);
  };

  if (resolution === 'raw') {
    const r = await ctx.db.query<{
      ts: Date;
      level_pct: number | null;
      distance_mm: number | null;
      sensor_status: string;
    }>(
      `SELECT ts, level_pct, distance_mm, sensor_status FROM telemetry
       WHERE device_id = $1 AND ts >= $2 AND ts < $3 ORDER BY ts LIMIT ${MAX_POINTS}`,
      [deviceId, from, to],
    );
    return {
      resolution,
      points: r.rows.map((p) => ({
        t: p.ts.toISOString(),
        level_pct: p.level_pct,
        level_min_pct: p.level_pct,
        level_max_pct: p.level_pct,
        volume_l: vol(p.distance_mm),
        sensor_status: p.sensor_status,
      })),
    };
  }

  const interval = RESOLUTIONS[resolution as keyof typeof RESOLUTIONS];
  // Buckets alinhados no fuso do usuário (1d = dia local).
  const tz = cfg?.timezone ?? 'America/Sao_Paulo';
  const r = await ctx.db.query<{
    bucket: Date;
    avg: number | null;
    min: number | null;
    max: number | null;
    dist: number | null;
    ok: string;
    status: string;
  }>(
    `SELECT date_bin($4::interval, ts AT TIME ZONE $5, '2000-01-01') AT TIME ZONE $5 AS bucket,
            avg(level_pct)::real AS avg, min(level_pct) AS min, max(level_pct) AS max,
            avg(distance_mm)::real AS dist,
            count(level_pct) AS ok, max(sensor_status) AS status
     FROM telemetry WHERE device_id = $1 AND ts >= $2 AND ts < $3
     GROUP BY 1 ORDER BY 1 LIMIT ${MAX_POINTS}`,
    [deviceId, from, to, interval, tz],
  );
  return {
    resolution,
    points: r.rows.map((p) => ({
      t: p.bucket.toISOString(),
      level_pct: p.avg === null ? null : round1(p.avg),
      level_min_pct: p.min,
      level_max_pct: p.max,
      volume_l: vol(p.dist),
      sensor_status: Number(p.ok) > 0 ? 'OK' : p.status,
    })),
  };
}

export async function listAlerts(ctx: Ctx, userId: string, deviceId: string, limit = 50) {
  await assertOwner(ctx, userId, deviceId);
  const n = Math.min(Math.max(Math.trunc(limit) || 50, 1), 200);
  const r = await ctx.db.query<{
    id: string;
    type: string;
    title: string;
    message: string;
    level_pct: number | null;
    created_at: Date;
  }>(
    `SELECT id, type, title, message, level_pct, created_at FROM alerts
     WHERE device_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [deviceId, n],
  );
  return r.rows.map((a) => ({
    id: a.id,
    type: a.type,
    title: a.title,
    message: a.message,
    level_pct: a.level_pct,
    created_at: a.created_at.toISOString(),
  }));
}
