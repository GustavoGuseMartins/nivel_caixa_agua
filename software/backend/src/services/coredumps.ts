/**
 * Coredumps do firmware: o aparelho envia a partição "coredump" no boot
 * seguinte a um crash. Guardamos os mais recentes de cada aparelho para
 * diagnóstico (decodificar com `esp-coredump` e o .elf da mesma versão).
 */
import type { Db } from '../db/pool.js';

/** A partição tem 64 KiB; folga para mudanças futuras na tabela de partições. */
export const MAX_COREDUMP_BYTES = 128 * 1024;
export const KEEP_PER_DEVICE = 5;
const MAX_SUMMARY_CHARS = 2048;
const FW_RE = /^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$/;

export interface CoredumpMeta {
  id: string;
  device_id: string;
  received_at: string;
  fw_version: string | null;
  summary: Record<string, string | number> | null;
  size: number;
}

/**
 * Resumo enviado pelo firmware no cabeçalho X-Crash-Summary (JSON plano).
 * É informativo: qualquer coisa fora do formato é descartada, não rejeita o upload.
 */
export function parseSummary(header: string | string[] | undefined): Record<string, string | number> | null {
  if (typeof header !== 'string' || header.length === 0 || header.length > MAX_SUMMARY_CHARS) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(header);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^[a-z0-9_]{1,32}$/.test(k)) continue;
    if (typeof v === 'string' && v.length <= 256) out[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

export async function storeCoredump(
  db: Db,
  deviceId: string,
  input: { fwVersion: string | undefined; summary: Record<string, string | number> | null; data: Buffer },
): Promise<string> {
  const fw = input.fwVersion && FW_RE.test(input.fwVersion) ? input.fwVersion : null;
  const r = await db.query<{ id: string }>(
    `INSERT INTO device_coredumps (device_id, fw_version, summary, size, data)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [deviceId, fw, input.summary ? JSON.stringify(input.summary) : null, input.data.length, input.data],
  );
  await db.query(
    `DELETE FROM device_coredumps WHERE device_id = $1 AND id NOT IN (
       SELECT id FROM device_coredumps WHERE device_id = $1 ORDER BY received_at DESC, id LIMIT $2)`,
    [deviceId, KEEP_PER_DEVICE],
  );
  return r.rows[0]!.id;
}

export async function listCoredumps(db: Db, deviceId: string): Promise<CoredumpMeta[]> {
  const r = await db.query<Omit<CoredumpMeta, 'received_at'> & { received_at: Date }>(
    `SELECT id, device_id, received_at, fw_version, summary, size FROM device_coredumps
     WHERE device_id = $1 ORDER BY received_at DESC`,
    [deviceId],
  );
  return r.rows.map((x) => ({ ...x, received_at: x.received_at.toISOString() }));
}

export async function getCoredumpData(db: Db, id: string): Promise<{ device_id: string; data: Buffer } | null> {
  const r = await db.query<{ device_id: string; data: Buffer }>(
    'SELECT device_id, data FROM device_coredumps WHERE id = $1',
    [id],
  );
  return r.rows[0] ?? null;
}
