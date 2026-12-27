import pg from 'pg';

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(databaseUrl: string, onError: (err: Error) => void = () => {}): Db {
  const pool = new pg.Pool({ connectionString: databaseUrl, max: 10, connectionTimeoutMillis: 5000 });
  // Sem este ouvinte, a queda do banco com conexões ociosas derruba o processo.
  pool.on('error', onError);
  return pool;
}

/** Executa `fn` numa transação; faz rollback em caso de erro. */
export async function withTx<T>(db: Db, fn: (c: DbClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  let broken: Error | undefined;
  // Com a conexão emprestada, o erro de queda chega ao cliente, não ao pool.
  const onError = (err: Error) => {
    broken = err;
  };
  c.on('error', onError);
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (err) {
    await c.query('ROLLBACK').catch((e: Error) => {
      broken = e;
    });
    throw err;
  } finally {
    c.off('error', onError);
    c.release(broken);
  }
}

/**
 * Falha passageira do banco (fora do ar, reiniciando, sem conexões, conflito
 * de transação): vale tentar de novo. Erros do próprio dado ou do código não.
 */
export function isTransientDbError(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (/^(08|40|53|57|58)[0-9A-Z]{3}$/.test(code)) return true;
  if (/^(ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH)$/.test(code)) return true;
  return /connection terminated|timeout exceeded when trying to connect|client has encountered a connection error/i.test(
    String(e?.message ?? ''),
  );
}
