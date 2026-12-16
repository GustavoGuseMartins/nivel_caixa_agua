import type { FastifyInstance } from 'fastify';

import type { Ctx } from '../services/context.js';
import * as users from '../services/users.js';

export async function meRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.addHook('onRequest', app.authenticate);

  app.get('/v1/me', async (req) => users.getMe(ctx, req.userId));

  app.post<{ Body: { token: string; platform: string } }>(
    '/v1/me/push-tokens',
    {
      schema: {
        body: {
          type: 'object',
          required: ['token', 'platform'],
          properties: {
            token: { type: 'string', minLength: 1, maxLength: 4096 },
            platform: { type: 'string', enum: ['android', 'ios'] },
          },
        },
      },
    },
    async (req, reply) => {
      await users.registerPushToken(ctx, req.userId, req.body);
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { token: string } }>('/v1/me/push-tokens/:token', async (req, reply) => {
    await users.deletePushToken(ctx, req.userId, req.params.token);
    return reply.code(204).send();
  });
}
