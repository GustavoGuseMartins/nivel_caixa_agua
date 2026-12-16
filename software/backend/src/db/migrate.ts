/**
 * Migrações SQL simples: aplica, em ordem, os arquivos de ./migrations ainda
 * não registrados em schema_migrations. Cada arquivo roda numa transação.
 */
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPool, type Db } from './pool.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

export async function migrate(db: Db, log: (msg: string) => void = () => {}): Promise<void> {
  // Uma única conexão: o advisory lock é por sessão.
  const c = await db.connect();
  try {
    await c.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    // Evita duas instâncias migrando ao mesmo tempo.
    await c.query('SELECT pg_advisory_lock(424242)');
    try {
      const done = new Set(
        (await c.query<{ name: string }>('SELECT name FROM schema_migrations')).rows.map((r) => r.name),
      );
      const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
      for (const f of files) {
        if (done.has(f)) continue;
        const sql = await readFile(join(MIGRATIONS_DIR, f), 'utf8');
        try {
          await c.query('BEGIN');
          await c.query(sql);
          await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
          await c.query('COMMIT');
          log(`migração aplicada: ${f}`);
        } catch (err) {
          await c.query('ROLLBACK');
          throw new Error(`falha na migração ${f}: ${(err as Error).message}`);
        }
      }
    } finally {
      await c.query('SELECT pg_advisory_unlock(424242)');
    }
  } finally {
    c.release();
  }
}

// Execução direta: `npm run migrate`
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error('DATABASE_URL ausente');
    process.exit(1);
  }
  const db = createPool(url);
  migrate(db, console.log)
    .then(() => db.end())
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
