/**
 * Publica um binário de firmware para OTA.
 *
 *   npm run firmware:publish -- <monitor_nivel.bin> [stable|beta] [--signing-key chave_publica.pem]
 *
 * Lê a versão do próprio binário (esp_app_desc), copia para FIRMWARE_DIR
 * como <versão>.bin, calcula SHA-256/tamanho e registra a release.
 * Requer DATABASE_URL, FIRMWARE_DIR e PUBLIC_BASE_URL (HTTPS).
 *
 * Com a chave pública de assinatura (--signing-key ou FIRMWARE_SIGNING_PUBKEY),
 * só publica imagem assinada por ela: uma imagem sem assinatura ou com outra
 * chave seria baixada e rejeitada por todos os aparelhos assinados.
 */
import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { createPool } from '../db/pool.js';
import { readEspAppInfo } from '../domain/espImage.js';
import { checkSignature } from '../domain/fwSignature.js';
import { parseSemver } from '../domain/semver.js';
import { insertRelease } from '../services/firmware.js';

const args = process.argv.slice(2);
const keyFlag = args.indexOf('--signing-key');
const keyPath = keyFlag >= 0 ? args[keyFlag + 1] : process.env.FIRMWARE_SIGNING_PUBKEY;
if (keyFlag >= 0) args.splice(keyFlag, 2);
const [file, channel = 'stable'] = args;
if (!file || (channel !== 'stable' && channel !== 'beta') || (keyFlag >= 0 && !keyPath)) {
  console.error('uso: npm run firmware:publish -- <arquivo.bin> [stable|beta] [--signing-key chave_publica.pem]');
  process.exit(1);
}
const { DATABASE_URL, FIRMWARE_DIR = './firmware-store', PUBLIC_BASE_URL } = process.env;
if (!DATABASE_URL || !PUBLIC_BASE_URL) {
  console.error('defina DATABASE_URL e PUBLIC_BASE_URL');
  process.exit(1);
}

const bin = await readFile(file);
const info = readEspAppInfo(bin);
if (!info) {
  console.error(`${file} não parece uma imagem de aplicação ESP-IDF`);
  process.exit(1);
}
if (info.projectName !== 'monitor_nivel') {
  console.error(`projeto inesperado no binário: "${info.projectName}"`);
  process.exit(1);
}
if (!parseSemver(info.version)) {
  console.error(`versão do binário não é semver: "${info.version}" (defina PROJECT_VER no CMakeLists)`);
  process.exit(1);
}
if (bin.length > 0x1e0000) {
  console.error(`binário (${bin.length} B) maior que a partição OTA (0x1E0000)`);
  process.exit(1);
}

let signingKey: KeyObject | undefined;
if (keyPath) {
  try {
    signingKey = createPublicKey(await readFile(keyPath));
  } catch (err) {
    console.error(`não foi possível ler a chave pública ${keyPath}: ${(err as Error).message}`);
    process.exit(1);
  }
}
const sig = checkSignature(bin, signingKey);
if (sig.status === 'invalid') {
  console.error(`assinatura inválida: ${sig.reason}`);
  process.exit(1);
}
if (sig.status === 'unsigned') {
  if (signingKey) {
    console.error('imagem sem assinatura, mas a chave de assinatura foi configurada (use tools/build_signed.sh)');
    process.exit(1);
  }
  console.warn('AVISO: imagem sem assinatura (perfil de desenvolvimento). Aparelhos com firmware assinado vão rejeitá-la.');
} else {
  console.log(`assinatura válida (chave ${sig.keyFingerprint})`);
  if (!signingKey) console.warn('AVISO: sem --signing-key, a chave da assinatura não foi comparada com a de produção.');
}

const sha256 = createHash('sha256').update(bin).digest('hex');
const name = `monitor_nivel-${info.version}.bin`;
await mkdir(FIRMWARE_DIR, { recursive: true });
await copyFile(file, join(resolve(FIRMWARE_DIR), name));
const url = `${PUBLIC_BASE_URL.replace(/\/$/, '')}/firmware/${name}`;

const db = createPool(DATABASE_URL);
try {
  await insertRelease(db, { version: info.version, channel, url, sha256, size: bin.length });
} finally {
  await db.end();
}
console.log(`publicado ${info.version} (${channel}) ${bin.length} B sha256=${sha256}\n${url}`);
