/** Montagem do servidor HTTP (sem I/O de inicialização: testável com inject). */
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

import fastifyJwt from '@fastify/jwt';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';

import { BrokerUnavailableError } from './broker/port.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes } from './routes/auth.js';
import { deviceApiRoutes } from './routes/deviceApi.js';
import { deviceRoutes } from './routes/devices.js';
import { meRoutes } from './routes/me.js';
import { HttpError, type Ctx } from './services/context.js';

declare module 'fastify' {
  interface FastifyInstance {
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    userId: string;
  }
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: { sub: string };
    user: { sub: string };
  }
}

export interface BuildOptions {
  logger?: boolean | object;
  /** Desliga o rate limit (testes). */
  rateLimit?: boolean;
  trustProxy?: boolean;
}

export async function buildApp(
  ctx: Omit<Ctx, 'log'>,
  opts: BuildOptions = {},
): Promise<{ app: FastifyInstance; ctx: Ctx }> {
  const app = Fastify({
    logger: opts.logger ?? false,
    trustProxy: opts.trustProxy ?? false,
    bodyLimit: 64 * 1024,
    // Tokens do FCM passam de 100 caracteres (padrão) em DELETE /v1/me/push-tokens/:token.
    routerOptions: { maxParamLength: 4096 },
  });
  const full: Ctx = { ...ctx, log: app.log };

  await app.register(fastifyJwt, { secret: ctx.config.jwtSecret });
  await app.register(fastifyRateLimit, { global: false, ...(opts.rateLimit === false ? { max: 1e9 } : {}) });
  if (opts.rateLimit === false) {
    // Mantém as opções por rota, mas sem efeito.
    app.addHook('onRoute', (route) => {
      const cfg = route.config as { rateLimit?: unknown } | undefined;
      if (cfg?.rateLimit) delete cfg.rateLimit;
    });
  }

  app.decorateRequest('userId', '');
  app.decorate('authenticate', async (req: FastifyRequest) => {
    try {
      const p = await req.jwtVerify<{ sub: string }>();
      req.userId = p.sub;
    } catch {
      throw new HttpError(401, 'UNAUTHORIZED');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      });
    }
    if (err instanceof BrokerUnavailableError) {
      req.log.error({ err }, 'broker indisponível');
      return reply.code(503).send({ error: 'BROKER_UNAVAILABLE', message: err.message });
    }
    const e = err as { validation?: unknown; statusCode?: number; code?: string; message: string };
    if (e.validation) {
      return reply.code(400).send({ error: 'VALIDATION', message: e.message });
    }
    if (e.statusCode && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ error: e.code ?? 'BAD_REQUEST', message: e.message });
    }
    req.log.error({ err }, 'erro não tratado');
    return reply.code(500).send({ error: 'INTERNAL' });
  });

  app.get('/healthz', async (_req, reply) => {
    const db = await full.db.query('SELECT 1').then(
      () => true,
      () => false,
    );
    const mqtt = full.broker.isConnected();
    return reply.code(db && mqtt ? 200 : 503).send({ ok: db && mqtt, db, mqtt });
  });

  await app.register(async (i) => authRoutes(i, full));
  await app.register(async (i) => meRoutes(i, full));
  await app.register(async (i) => deviceRoutes(i, full));
  await app.register(async (i) => deviceApiRoutes(i, full));
  await app.register(async (i) => adminRoutes(i, full));

  // Binários de firmware (em produção o Caddy pode servir direto do volume).
  const fwDir = resolve(ctx.config.firmwareDir);
  mkdirSync(fwDir, { recursive: true });
  await app.register(fastifyStatic, { root: fwDir, prefix: '/firmware/', decorateReply: false, index: false });

  return { app, ctx: full };
}
