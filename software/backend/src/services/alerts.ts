/** Persistência do estado do motor de alertas, registro e envio de push. */
import {
  alertText,
  normalizeAlertState,
  type AlertEvent,
  type AlertState,
} from '../domain/alerts.js';
import type { DbClient, Db } from '../db/pool.js';
import type { Ctx } from './context.js';

type Q = Db | DbClient;

/** Lê o estado com lock de linha (chamar dentro de transação). */
export async function loadAlertStateForUpdate(c: DbClient, deviceId: string): Promise<AlertState> {
  await c.query(
    `INSERT INTO alert_state (device_id, state) VALUES ($1, '{}'::jsonb) ON CONFLICT DO NOTHING`,
    [deviceId],
  );
  const r = await c.query<{ state: unknown }>(
    'SELECT state FROM alert_state WHERE device_id = $1 FOR UPDATE',
    [deviceId],
  );
  return normalizeAlertState(r.rows[0]?.state);
}

export async function saveAlertState(q: Q, deviceId: string, s: AlertState): Promise<void> {
  await q.query(
    `INSERT INTO alert_state (device_id, state, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (device_id) DO UPDATE SET state = EXCLUDED.state, updated_at = now()`,
    [deviceId, JSON.stringify(s)],
  );
}

export interface StoredAlert {
  id: string;
  deviceId: string;
  type: string;
  title: string;
  message: string;
  levelPct: number | null;
}

/** Grava os alertas (na transação do chamador). O push vai depois do COMMIT. */
export async function recordAlerts(
  c: Q,
  deviceId: string,
  deviceName: string,
  events: AlertEvent[],
): Promise<StoredAlert[]> {
  const out: StoredAlert[] = [];
  for (const ev of events) {
    const { title, message } = alertText(ev, deviceName);
    const levelPct = ev.levelPct ?? null;
    const r = await c.query<{ id: string }>(
      `INSERT INTO alerts (device_id, type, title, message, level_pct)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [deviceId, ev.type, title, message, levelPct],
    );
    out.push({ id: r.rows[0]!.id, deviceId, type: ev.type, title, message, levelPct });
  }
  return out;
}

/** Envia push ao dono do dispositivo e apaga tokens inválidos. Nunca lança. */
export async function dispatchAlerts(ctx: Ctx, alerts: StoredAlert[]): Promise<void> {
  if (alerts.length === 0) return;
  try {
    const deviceId = alerts[0]!.deviceId;
    const r = await ctx.db.query<{ token: string }>(
      `SELECT p.token FROM push_tokens p JOIN devices d ON d.owner_id = p.user_id
       WHERE d.device_id = $1`,
      [deviceId],
    );
    const tokens = r.rows.map((x) => x.token);
    if (tokens.length === 0) return;
    for (const a of alerts) {
      const res = await ctx.push.send(tokens, {
        title: a.title,
        body: a.message,
        data: { alert_id: a.id, device_id: a.deviceId, type: a.type },
      });
      if (res.invalidTokens.length) {
        await ctx.db.query('DELETE FROM push_tokens WHERE token = ANY($1)', [res.invalidTokens]);
        ctx.log.info({ n: res.invalidTokens.length }, 'tokens de push inválidos removidos');
      }
    }
  } catch (err) {
    ctx.log.error({ err }, 'falha ao enviar push');
  }
}
