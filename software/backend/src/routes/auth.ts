import type { FastifyInstance } from 'fastify';

import type { Ctx } from '../services/context.js';
import * as users from '../services/users.js';

const tokensBody = {
  type: 'object',
  required: ['refresh_token'],
  properties: { refresh_token: { type: 'string', minLength: 10, maxLength: 200 } },
  additionalProperties: false,
} as const;

export async function authRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const sign: users.SignAccess = (p) => app.jwt.sign(p, { expiresIn: ctx.config.accessTokenTtlS });
  // Força bruta / enumeração: limite por IP nas rotas públicas de autenticação.
  const rateLimit = { max: 10, timeWindow: '1 minute' };

  app.post<{ Body: { email: string; password: string; name: string } }>(
    '/v1/auth/register',
    {
      config: { rateLimit },
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password', 'name'],
          properties: {
            email: { type: 'string', maxLength: 254 },
            password: { type: 'string', minLength: 8, maxLength: 200 },
            name: { type: 'string', minLength: 1, maxLength: 120 },
          },
        },
      },
    },
    async (req, reply) => reply.code(201).send(await users.register(ctx, sign, req.body)),
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/v1/auth/login',
    {
      config: { rateLimit },
      schema: {
        body: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', maxLength: 254 },
            password: { type: 'string', maxLength: 200 },
          },
        },
      },
    },
    async (req) => users.login(ctx, sign, req.body),
  );

  app.post<{ Body: { refresh_token: string } }>(
    '/v1/auth/refresh',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } }, schema: { body: tokensBody } },
    async (req) => users.refresh(ctx, sign, req.body.refresh_token),
  );

  app.post<{ Body: { refresh_token: string } }>(
    '/v1/auth/logout',
    { schema: { body: tokensBody } },
    async (req, reply) => {
      await users.logout(ctx, req.body.refresh_token);
      return reply.code(204).send();
    },
  );
}
