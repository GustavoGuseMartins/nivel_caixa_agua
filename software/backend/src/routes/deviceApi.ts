import type { FastifyInstance } from 'fastify';

import type { Ctx } from '../services/context.js';
import * as devices from '../services/devices.js';
import { latestRelease } from '../services/firmware.js';

/** Rotas chamadas pelo firmware. */
export async function deviceApiRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.post<{ Body: { device_id: string; claim_token: string; fw_version: string } }>(
    '/v1/device-api/claim',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        body: {
          type: 'object',
          required: ['device_id', 'claim_token', 'fw_version'],
          properties: {
            device_id: { type: 'string', maxLength: 40 },
            claim_token: { type: 'string', minLength: 10, maxLength: 128 },
            fw_version: { type: 'string', maxLength: 32 },
          },
        },
      },
    },
    async (req) => devices.claimDevice(ctx, req.body),
  );

  app.get<{ Querystring: { channel?: string } }>(
    '/v1/device-api/firmware/latest',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const deviceId = await devices.authenticateDevice(ctx, req.headers.authorization);
      const rel = await latestRelease(ctx, deviceId, req.query.channel);
      return rel ? rel : reply.code(204).send();
    },
  );
}
