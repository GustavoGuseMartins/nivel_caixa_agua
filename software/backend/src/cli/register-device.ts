/**
 * Registra a identidade de fábrica de um aparelho.
 *
 *   npm run device:register -- <device_id> --out fctry.csv   (fábrica: gera chave e PoP)
 *   npm run device:register -- <device_id> --key <hex>       (placa de desenvolvimento)
 *
 * Com --out, grava o CSV do nvs_partition_gen.py (segredo: apague depois de
 * gravar a placa) e imprime o conteúdo do QR da etiqueta. Com --key, registra
 * a chave que o firmware gerou e imprimiu no console. --replace troca a chave
 * de um aparelho já registrado. Requer DATABASE_URL.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { createPool } from '../db/pool.js';
import { DEVICE_ID_RE } from '../services/devices.js';
import { factoryNvsCsv, generateClaimKey, generatePop, registerIdentity } from '../services/identities.js';

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, key: { type: 'string' }, replace: { type: 'boolean', default: false } },
});
const deviceId = positionals[0];
if (!deviceId || positionals.length > 1 || Boolean(values.out) === Boolean(values.key)) {
  fail('uso: npm run device:register -- <device_id> (--out fctry.csv | --key <64 hex>) [--replace]');
}
if (!DEVICE_ID_RE.test(deviceId)) fail(`device_id inválido: ${deviceId} (ex.: esp32c3_a0b1c2d3e4f5)`);
if (values.key && !/^[0-9a-fA-F]{64}$/.test(values.key)) fail('--key deve ter 64 caracteres hexadecimais');
if (!process.env.DATABASE_URL) fail('defina DATABASE_URL');

const key = values.key ? Buffer.from(values.key, 'hex') : generateClaimKey();
const pop = generatePop();
// O arquivo vem antes do registro: sem ele a chave gerada se perderia.
if (values.out) writeFileSync(values.out, factoryNvsCsv(key, pop), { mode: 0o600, flag: 'wx' });

const db = createPool(process.env.DATABASE_URL);
try {
  if (!(await registerIdentity(db, deviceId, key, values.replace))) {
    console.error(`${deviceId} já está registrado; use --replace para trocar a chave${values.out ? ` (ignore ${values.out})` : ''}`);
    process.exitCode = 1;
  } else {
    console.log(`registrado ${deviceId}`);
    if (values.out) {
      const name = `NIVEL-${deviceId.slice(-4).toUpperCase()}`;
      console.log(`CSV da partição fctry: ${values.out}`);
      console.log(`QR da etiqueta: ${JSON.stringify({ ver: 'v1', name, pop, transport: 'ble' })}`);
    }
  }
} finally {
  await db.end();
}
