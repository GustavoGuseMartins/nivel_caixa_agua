/** Registro de fábrica dos aparelhos (chave usada na prova de posse). */
import { randomBytes, randomInt } from 'node:crypto';

import { CLAIM_KEY_BYTES } from '../auth/claimProof.js';
import type { Db } from '../db/pool.js';
import { DEVICE_ID_RE } from './devices.js';

// Mesmo alfabeto do firmware (storage_get_pop): sem 0/O nem 1/l/i.
const POP_ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';

export const generateClaimKey = (): Buffer => randomBytes(CLAIM_KEY_BYTES);

export const generatePop = (): string =>
  Array.from({ length: 8 }, () => POP_ALPHABET[randomInt(POP_ALPHABET.length)]).join('');

/**
 * Registra a chave do aparelho. Devolve false se já havia registro e `replace`
 * não foi pedido (trocar a chave invalida a que está gravada no aparelho).
 */
export async function registerIdentity(db: Db, deviceId: string, key: Buffer, replace = false): Promise<boolean> {
  if (!DEVICE_ID_RE.test(deviceId)) throw new Error(`device_id inválido: ${deviceId}`);
  if (key.length !== CLAIM_KEY_BYTES) throw new Error(`a chave deve ter ${CLAIM_KEY_BYTES} bytes`);
  const r = await db.query(
    `INSERT INTO device_identities (device_id, claim_key) VALUES ($1, $2)
     ON CONFLICT (device_id) ${
       replace ? 'DO UPDATE SET claim_key = EXCLUDED.claim_key, registered_at = now()' : 'DO NOTHING'
     }`,
    [deviceId, key],
  );
  return r.rowCount === 1;
}

/** CSV de entrada do nvs_partition_gen.py para a partição fctry. */
export function factoryNvsCsv(key: Buffer, pop: string): string {
  return ['key,type,encoding,value', 'fctry,namespace,,', `pop,data,string,${pop}`, `claim_key,data,hex2bin,${key.toString('hex')}`, ''].join(
    '\n',
  );
}
