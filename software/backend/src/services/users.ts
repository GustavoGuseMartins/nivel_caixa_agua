/** Contas, sessões (access JWT + refresh opaco com rotação) e tokens de push. */
import { hashPassword, randomToken, sha256Hex, verifyPassword } from '../auth/crypto.js';
import { withTx } from '../db/pool.js';
import { HttpError, type Ctx } from './context.js';

export interface Tokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

export type SignAccess = (payload: { sub: string }) => string;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Hash fixo para igualar o tempo de resposta quando o e-mail não existe.
let dummyHash: Promise<string> | null = null;

async function issueTokens(ctx: Ctx, sign: SignAccess, userId: string): Promise<Tokens> {
  const refresh = randomToken(32);
  const expires = new Date(ctx.now() + ctx.config.refreshTokenTtlDays * 86400_000);
  await ctx.db.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, $3)', [
    userId,
    sha256Hex(refresh),
    expires,
  ]);
  return {
    access_token: sign({ sub: userId }),
    refresh_token: refresh,
    expires_in: ctx.config.accessTokenTtlS,
  };
}

export async function register(
  ctx: Ctx,
  sign: SignAccess,
  input: { email: string; password: string; name: string },
): Promise<Tokens> {
  const email = input.email.trim();
  const name = input.name.trim();
  if (!EMAIL_RE.test(email) || email.length > 254) throw new HttpError(422, 'INVALID_EMAIL');
  if (input.password.length < 8 || input.password.length > 200) throw new HttpError(422, 'WEAK_PASSWORD');
  if (name.length < 1 || name.length > 120) throw new HttpError(422, 'INVALID_NAME');
  const hash = await hashPassword(input.password);
  try {
    const r = await ctx.db.query<{ id: string }>(
      'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id',
      [email, name, hash],
    );
    return issueTokens(ctx, sign, r.rows[0]!.id);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw new HttpError(409, 'EMAIL_IN_USE');
    throw err;
  }
}

export async function login(
  ctx: Ctx,
  sign: SignAccess,
  input: { email: string; password: string },
): Promise<Tokens> {
  const r = await ctx.db.query<{ id: string; password_hash: string }>(
    'SELECT id, password_hash FROM users WHERE lower(email) = lower($1)',
    [input.email.trim()],
  );
  const u = r.rows[0];
  if (!u) {
    dummyHash ??= hashPassword('dummy-password');
    await verifyPassword(input.password, await dummyHash);
    throw new HttpError(401, 'INVALID_CREDENTIALS');
  }
  if (!(await verifyPassword(input.password, u.password_hash))) {
    throw new HttpError(401, 'INVALID_CREDENTIALS');
  }
  return issueTokens(ctx, sign, u.id);
}

/**
 * Rotação: cada refresh token vale uma vez. Reuso de um token já revogado
 * indica vazamento — todas as sessões do usuário são revogadas.
 */
export async function refresh(ctx: Ctx, sign: SignAccess, token: string): Promise<Tokens> {
  const userId = await withTx(ctx.db, async (c) => {
    const r = await c.query<{ id: string; user_id: string; expires_at: Date; revoked_at: Date | null }>(
      'SELECT id, user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
      [sha256Hex(token)],
    );
    const t = r.rows[0];
    if (!t) return null;
    if (t.revoked_at) {
      await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [
        t.user_id,
      ]);
      ctx.log.warn({ user_id: t.user_id }, 'reuso de refresh token: sessões revogadas');
      return 'REUSED' as const;
    }
    if (t.expires_at.getTime() < ctx.now()) return null;
    await c.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [t.id]);
    return t.user_id;
  });
  if (!userId || userId === 'REUSED') throw new HttpError(401, 'INVALID_REFRESH_TOKEN');
  return issueTokens(ctx, sign, userId);
}

export async function logout(ctx: Ctx, token: string): Promise<void> {
  await ctx.db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [
    sha256Hex(token),
  ]);
}

export async function getMe(ctx: Ctx, userId: string) {
  const r = await ctx.db.query<{ id: string; email: string; name: string }>(
    'SELECT id, email, name FROM users WHERE id = $1',
    [userId],
  );
  if (!r.rows[0]) throw new HttpError(401, 'UNAUTHORIZED');
  return r.rows[0];
}

/** Um token de push pertence a um único usuário (troca de conta no aparelho). */
export async function registerPushToken(
  ctx: Ctx,
  userId: string,
  input: { token: string; platform: string },
): Promise<void> {
  if (!input.token || input.token.length > 4096) throw new HttpError(422, 'INVALID_TOKEN');
  if (input.platform !== 'android' && input.platform !== 'ios') throw new HttpError(422, 'INVALID_PLATFORM');
  await ctx.db.query(
    `INSERT INTO push_tokens (token, user_id, platform) VALUES ($1, $2, $3)
     ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
       updated_at = now()`,
    [input.token, userId, input.platform],
  );
}

export async function deletePushToken(ctx: Ctx, userId: string, token: string): Promise<void> {
  await ctx.db.query('DELETE FROM push_tokens WHERE token = $1 AND user_id = $2', [token, userId]);
}
