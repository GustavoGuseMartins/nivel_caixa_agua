/** Releases de firmware (OTA). */
import { compareSemver, parseSemver } from '../domain/semver.js';
import type { Db } from '../db/pool.js';
import { HttpError, type Ctx } from './context.js';

export interface FirmwareRelease {
  version: string;
  url: string;
  sha256: string;
  size: number;
  mandatory: boolean;
}

/**
 * Maior versão do canal. O canal beta também recebe releases estáveis mais
 * novas (beta nunca fica para trás do stable).
 */
export async function latestRelease(
  ctx: Ctx,
  deviceId: string,
  requestedChannel?: string,
): Promise<FirmwareRelease | null> {
  let channel = requestedChannel;
  if (channel !== 'stable' && channel !== 'beta') {
    const r = await ctx.db.query<{ ch: string | null }>(
      `SELECT config->>'ota_channel' AS ch FROM device_configs WHERE device_id = $1`,
      [deviceId],
    );
    channel = r.rows[0]?.ch === 'beta' ? 'beta' : 'stable';
  }
  const channels = channel === 'beta' ? ['stable', 'beta'] : ['stable'];
  const r = await ctx.db.query<{ version: string; url: string; sha256: string; size: number }>(
    'SELECT version, url, sha256, size FROM firmware_releases WHERE channel = ANY($1) AND withdrawn_at IS NULL',
    [channels],
  );
  const best = r.rows.sort((a, b) => compareSemver(b.version, a.version))[0];
  return best ? { ...best, mandatory: false } : null;
}

export async function insertRelease(
  db: Db,
  rel: { version: string; channel: string; url: string; sha256: string; size: number },
): Promise<void> {
  if (!parseSemver(rel.version)) throw new HttpError(422, 'INVALID_VERSION');
  if (rel.channel !== 'stable' && rel.channel !== 'beta') throw new HttpError(422, 'INVALID_CHANNEL');
  if (!/^https:\/\//.test(rel.url) && !/^http:\/\/localhost[:/]/.test(rel.url)) {
    throw new HttpError(422, 'URL_MUST_BE_HTTPS');
  }
  const r = await db.query(
    `INSERT INTO firmware_releases (version, channel, url, sha256, size) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (version, channel) DO UPDATE SET url = EXCLUDED.url, sha256 = EXCLUDED.sha256,
       size = EXCLUDED.size, created_at = now()
     WHERE firmware_releases.withdrawn_at IS NULL`,
    [rel.version, rel.channel, rel.url, rel.sha256.toLowerCase(), rel.size],
  );
  // Aparelhos que recusaram a versão retirada não a tentariam de novo.
  if (r.rowCount === 0) throw new HttpError(409, 'VERSION_WITHDRAWN', 'versão retirada: publique com um número novo');
}

/** Deixa de oferecer a versão. Devolve false se ela não existe ou já foi retirada. */
export async function withdrawRelease(db: Db, version: string, channel: string): Promise<boolean> {
  const r = await db.query(
    `UPDATE firmware_releases SET withdrawn_at = now()
     WHERE version = $1 AND channel = $2 AND withdrawn_at IS NULL`,
    [version, channel],
  );
  return r.rowCount === 1;
}
