/**
 * Retira uma versão de firmware: ela deixa de ser oferecida e o canal volta
 * para a maior versão restante (os aparelhos não fazem downgrade).
 *
 *   npm run firmware:withdraw -- <versão> <stable|beta>
 */
import { createPool } from '../db/pool.js';
import { withdrawRelease } from '../services/firmware.js';

const [version, channel] = process.argv.slice(2);
if (!version || (channel !== 'stable' && channel !== 'beta') || !process.env.DATABASE_URL) {
  console.error('uso: npm run firmware:withdraw -- <versão> <stable|beta>   (requer DATABASE_URL)');
  process.exit(1);
}
const db = createPool(process.env.DATABASE_URL);
try {
  if (await withdrawRelease(db, version, channel)) console.log(`retirada ${version} (${channel})`);
  else {
    console.error(`${version} (${channel}) não existe ou já foi retirada`);
    process.exitCode = 1;
  }
} finally {
  await db.end();
}
