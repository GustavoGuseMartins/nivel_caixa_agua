/**
 * Publica um binário de firmware para OTA.
 *
 *   npm run firmware:publish -- <monitor_nivel.bin> [stable|beta]
 *
 * Lê a versão do próprio binário (esp_app_desc), copia para FIRMWARE_DIR
 * como <versão>.bin, calcula SHA-256/tamanho e registra a release.
 * Requer DATABASE_URL, FIRMWARE_DIR e PUBLIC_BASE_URL (HTTPS).
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

import { createPool } from '../db/pool.js';
import { readEspAppInfo } from '../domain/espImage.js';
import { parseSemver } from '../domain/semver.js';
import { insertRelease } from '../services/firmware.js';

const [file, channel = 'stable'] = process.argv.slice(2);
if (!file || (channel !== 'stable' && channel !== 'beta')) {
  console.error('uso: npm run firmware:publish -- <arquivo.bin> [stable|beta]');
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
