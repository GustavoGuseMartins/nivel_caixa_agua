/**
 * Ingestão das mensagens MQTT dos dispositivos.
 *
 * Garantias:
 *  - device_id do payload == device_id do tópico (a ACL do broker já impede
 *    publicar em tópico alheio; isto barra payload forjado/corrompido);
 *  - só dispositivos vinculados;
 *  - reentregas QoS 1 são descartadas pelo índice único (sem alerta duplo);
 *  - leituras fora de ordem entram no histórico, mas não reavaliam alertas
 *    nem sobrescrevem a "última leitura"; as em ordem, mas velhas (buffer
 *    offline), seguem a regra de leitura velha de domain/alerts.ts.
 */
import {
  deviceSeen,
  evaluateReading,
  evaluateSilence,
  settingsFromConfig,
  type AlertEvent,
} from '../domain/alerts.js';
import { validateTelemetry, type DeviceConfig } from '../domain/contracts.js';
import { isBeyondEmpty, levelPct, round1 } from '../domain/level.js';
import { withTx } from '../db/pool.js';
import type { InboundKind } from '../broker/port.js';
import {
  dispatchAlerts,
  loadAlertStateForUpdate,
  recordAlerts,
  saveAlertState,
  type StoredAlert,
} from './alerts.js';
import type { Ctx } from './context.js';

/** Relógio do dispositivo à frente disto é considerado errado. */
export const MAX_FUTURE_SKEW_MS = 5 * 60_000;

const CORE_FIELDS = new Set([
  'device_id',
  'timestamp',
  'distance_mm',
  'level_pct',
  'rssi',
  'sensor_status',
  'fw_version',
  'event',
  'seq',
  'boot_count',
]);

export type IngestResult =
  | { status: 'stored'; alerts: StoredAlert[]; late: boolean }
  | { status: 'duplicate' }
  | { status: 'rejected'; reason: string }
  | { status: 'ignored'; reason: string };

function parseJson(payload: Buffer | string): unknown {
  try {
    return JSON.parse(typeof payload === 'string' ? payload : payload.toString('utf8'));
  } catch {
    return undefined;
  }
}

export async function handleInbound(
  ctx: Ctx,
  deviceId: string,
  kind: InboundKind,
  payload: Buffer | string,
  retained = false,
): Promise<IngestResult> {
  switch (kind) {
    case 'telemetry':
      return ingestTelemetry(ctx, deviceId, payload);
    case 'status':
      return handleStatus(ctx, deviceId, payload, retained);
    case 'config/ack':
      return handleConfigAck(ctx, deviceId, payload);
    case 'cmd/ack':
      return handleCmdAck(ctx, deviceId, payload);
  }
}

export async function ingestTelemetry(
  ctx: Ctx,
  deviceId: string,
  payload: Buffer | string,
): Promise<IngestResult> {
  const v = validateTelemetry(parseJson(payload));
  if (!v.ok || !v.value) {
    ctx.log.warn({ device_id: deviceId, errors: v.errors }, 'telemetria inválida descartada');
    return { status: 'rejected', reason: 'SCHEMA' };
  }
  const t = v.value;
  if (t.device_id !== deviceId) {
    ctx.log.warn({ device_id: deviceId, payload_id: t.device_id }, 'device_id do payload difere do tópico');
    return { status: 'rejected', reason: 'DEVICE_ID_MISMATCH' };
  }

  const now = ctx.now();
  const devTs = t.timestamp === null ? null : t.timestamp * 1000;
  const ts = devTs !== null && devTs <= now + MAX_FUTURE_SKEW_MS ? devTs : now;

  const extra: Record<string, unknown> = {};
  for (const [k, val] of Object.entries(t)) if (!CORE_FIELDS.has(k)) extra[k] = val;
  if (devTs !== null && devTs !== ts) extra.device_timestamp = t.timestamp;

  const result = await withTx(ctx.db, async (c): Promise<IngestResult> => {
    const d = await c.query<{ name: string; last_reading_at: Date | null; config: DeviceConfig | null }>(
      `SELECT d.name, d.last_reading_at, cfg.config
       FROM devices d LEFT JOIN device_configs cfg USING (device_id)
       WHERE d.device_id = $1 AND d.owner_id IS NOT NULL FOR UPDATE OF d`,
      [deviceId],
    );
    const dev = d.rows[0];
    if (!dev) return { status: 'ignored', reason: 'NOT_CLAIMED' };

    let sensorStatus = t.sensor_status;
    let distance = t.distance_mm;
    // O aparelho já filtra isto, mas a calibração do backend pode ser mais nova.
    if (sensorStatus === 'OK' && distance !== null && dev.config && isBeyondEmpty(dev.config.calibration, distance)) {
      extra.rejected_distance_mm = distance;
      sensorStatus = 'OUT_OF_RANGE';
      distance = null;
    }
    const ok = sensorStatus === 'OK' && distance !== null;
    let level: number | null = null;
    if (ok && dev.config) {
      level = round1(levelPct(dev.config.calibration, distance as number));
    } else if (ok) {
      level = t.level_pct;
    }

    const ins = await c.query(
      `INSERT INTO telemetry (device_id, ts, distance_mm, level_pct, device_level_pct, rssi,
         sensor_status, fw_version, event, seq, boot_count, extra)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT DO NOTHING`,
      [
        deviceId,
        new Date(ts),
        distance,
        level,
        t.level_pct,
        t.rssi,
        sensorStatus,
        t.fw_version,
        t.event ?? 'periodic',
        t.seq ?? null,
        t.boot_count ?? null,
        Object.keys(extra).length ? JSON.stringify(extra) : null,
      ],
    );

    await c.query(
      `UPDATE devices SET last_seen_at = $2, fw_version = $3, last_rssi = $4,
         connection_state = 'online' WHERE device_id = $1`,
      [deviceId, new Date(now), t.fw_version, t.rssi],
    );

    let state = await loadAlertStateForUpdate(c, deviceId);
    let events: AlertEvent[] = [];

    if (ins.rowCount === 0) {
      const seen = deviceSeen(state);
      if (seen.events.length) {
        await saveAlertState(c, deviceId, seen.state);
        const alerts = await recordAlerts(c, deviceId, dev.name, seen.events);
        return { status: 'stored', alerts, late: true };
      }
      return { status: 'duplicate' };
    }

    const newest = dev.last_reading_at === null || ts >= dev.last_reading_at.getTime();
    if (newest) {
      await c.query(
        `UPDATE devices SET last_reading_at = $2, last_level_pct = $3, last_distance_mm = $4,
           last_sensor_status = $5 WHERE device_id = $1`,
        [deviceId, new Date(ts), level, distance, sensorStatus],
      );
    }

    const chronological = state.lastTs === null || ts > state.lastTs;
    if (chronological && dev.config) {
      const out = evaluateReading(
        state,
        { ts, sensorStatus, levelPct: level },
        settingsFromConfig(dev.config),
        now,
      );
      state = out.state;
      events = out.events;
    } else {
      const out = deviceSeen(state);
      state = out.state;
      events = out.events;
    }
    await saveAlertState(c, deviceId, state);
    const alerts = await recordAlerts(c, deviceId, dev.name, events);
    return { status: 'stored', alerts, late: !chronological };
  });

  if (result.status === 'stored') await dispatchAlerts(ctx, result.alerts);
  return result;
}

const STATES = new Set(['online', 'offline', 'shutdown']);

/**
 * Status retido/LWT. Mensagens retidas (recebidas ao o backend assinar)
 * atualizam o estado mas não contam como "visto agora".
 */
export async function handleStatus(
  ctx: Ctx,
  deviceId: string,
  payload: Buffer | string,
  retained: boolean,
): Promise<IngestResult> {
  const raw = typeof payload === 'string' ? payload : payload.toString('utf8');
  if (raw === '') return { status: 'ignored', reason: 'EMPTY' };
  const j = parseJson(raw) as { state?: unknown; fw_version?: unknown } | undefined;
  const st = typeof j?.state === 'string' ? j.state : '';
  if (!STATES.has(st)) return { status: 'rejected', reason: 'SCHEMA' };
  const fw = typeof j?.fw_version === 'string' && j.fw_version.length <= 32 ? j.fw_version : null;
  const live = st === 'online' && !retained;

  const result = await withTx(ctx.db, async (c): Promise<IngestResult> => {
    const r = await c.query<{ name: string }>(
      `UPDATE devices SET connection_state = $2,
         fw_version = coalesce($3, fw_version),
         last_seen_at = CASE WHEN $4 THEN $5 ELSE last_seen_at END
       WHERE device_id = $1 AND owner_id IS NOT NULL RETURNING name`,
      [deviceId, st, fw, live, new Date(ctx.now())],
    );
    const dev = r.rows[0];
    if (!dev) return { status: 'ignored', reason: 'NOT_CLAIMED' };
    if (!live) return { status: 'stored', alerts: [], late: false };
    const state = await loadAlertStateForUpdate(c, deviceId);
    const seen = deviceSeen(state);
    if (seen.events.length) await saveAlertState(c, deviceId, seen.state);
    const alerts = await recordAlerts(c, deviceId, dev.name, seen.events);
    return { status: 'stored', alerts, late: false };
  });
  if (result.status === 'stored') await dispatchAlerts(ctx, result.alerts);
  return result;
}

export async function handleConfigAck(
  ctx: Ctx,
  deviceId: string,
  payload: Buffer | string,
): Promise<IngestResult> {
  const j = parseJson(payload) as { config_version?: unknown; ok?: unknown; error?: unknown } | undefined;
  if (typeof j?.config_version !== 'number' || typeof j.ok !== 'boolean') {
    return { status: 'rejected', reason: 'SCHEMA' };
  }
  const error = j.ok ? null : String(j.error ?? 'UNKNOWN').slice(0, 64);
  // Só registra o ack da versão vigente (acks antigos chegando atrasados não contam).
  await ctx.db.query(
    `UPDATE device_configs SET acked_version = CASE WHEN $3 THEN $2 ELSE acked_version END,
       ack_error = $4 WHERE device_id = $1 AND version = $2`,
    [deviceId, j.config_version, j.ok, error],
  );
  await touch(ctx, deviceId);
  if (error) ctx.log.warn({ device_id: deviceId, version: j.config_version, error }, 'config rejeitada');
  return { status: 'stored', alerts: [], late: false };
}

export async function handleCmdAck(
  ctx: Ctx,
  deviceId: string,
  payload: Buffer | string,
): Promise<IngestResult> {
  const j = parseJson(payload) as { id?: unknown; ok?: unknown; error?: unknown } | undefined;
  if (typeof j?.id !== 'string') return { status: 'rejected', reason: 'SCHEMA' };
  ctx.log.info({ device_id: deviceId, cmd_id: j.id, ok: j.ok, error: j.error }, 'ack de comando');
  await touch(ctx, deviceId);
  return { status: 'stored', alerts: [], late: false };
}

async function touch(ctx: Ctx, deviceId: string): Promise<void> {
  await ctx.db.query(
    `UPDATE devices SET last_seen_at = $2, connection_state = 'online'
     WHERE device_id = $1 AND owner_id IS NOT NULL`,
    [deviceId, new Date(ctx.now())],
  );
}

/**
 * Job periódico: dispositivos silenciosos há mais de offlineAfterMin geram
 * DEVICE_OFFLINE (uma vez por episódio). Desligado pelo botão ("shutdown")
 * não conta: foi o usuário.
 */
export async function checkOfflineDevices(ctx: Ctx): Promise<number> {
  const cutoff = new Date(ctx.now() - ctx.config.offlineAfterMin * 60_000);
  const r = await ctx.db.query<{ device_id: string }>(
    `SELECT d.device_id FROM devices d LEFT JOIN alert_state s USING (device_id)
     WHERE d.owner_id IS NOT NULL AND d.last_seen_at < $1 AND d.connection_state <> 'shutdown'
       AND coalesce(s.state #>> '{offline,alerted}', 'false') <> 'true'`,
    [cutoff],
  );
  let n = 0;
  for (const { device_id } of r.rows) {
    const alerts = await withTx(ctx.db, async (c) => {
      const d = await c.query<{ name: string; last_seen_at: Date | null }>(
        `SELECT name, last_seen_at FROM devices
         WHERE device_id = $1 AND connection_state <> 'shutdown' FOR UPDATE`,
        [device_id],
      );
      const dev = d.rows[0];
      if (!dev) return [];
      const state = await loadAlertStateForUpdate(c, device_id);
      const out = evaluateSilence(
        state,
        dev.last_seen_at?.getTime() ?? null,
        ctx.now(),
        ctx.config.offlineAfterMin,
      );
      if (!out.events.length) return [];
      await saveAlertState(c, device_id, out.state);
      return recordAlerts(c, device_id, dev.name, out.events);
    });
    n += alerts.length;
    await dispatchAlerts(ctx, alerts);
  }
  return n;
}
