import type { FastifyInstance } from 'fastify';

import type { Ctx } from '../services/context.js';
import { MAX_COREDUMP_BYTES, parseSummary, storeCoredump } from '../services/coredumps.js';
import * as devices from '../services/devices.js';
import { latestRelease } from '../services/firmware.js';

/** Rotas chamadas pelo firmware. */
export async function deviceApiRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.post<{ Body: { device_id: string; claim_token: string; fw_version: string; proof: string } }>(
    '/v1/device-api/claim',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        body: {
          type: 'object',
          required: ['device_id', 'claim_token', 'fw_version', 'proof'],
          properties: {
            device_id: { type: 'string', maxLength: 40 },
            claim_token: { type: 'string', minLength: 10, maxLength: 128 },
            fw_version: { type: 'string', maxLength: 32 },
            proof: { type: 'string', pattern: '^[0-9a-f]{64}$' },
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

  // Corpo binário só nesta rota (o plugin é encapsulado).
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_COREDUMP_BYTES }, (_req, body, done) =>
    done(null, body),
  );

  /** Coredump do crash anterior, enviado pelo firmware no boot seguinte. */
  app.post<{ Body: Buffer }>(
    '/v1/device-api/coredump',
    { bodyLimit: MAX_COREDUMP_BYTES, config: { rateLimit: { max: 5, timeWindow: '1 hour' } } },
    async (req, reply) => {
      const deviceId = await devices.authenticateDevice(ctx, req.headers.authorization);
      if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
        return reply.code(400).send({ error: 'INVALID_BODY', message: 'Envie a partição como application/octet-stream.' });
      }
      const fw = req.headers['x-fw-version'];
      const id = await storeCoredump(ctx.db, deviceId, {
        fwVersion: typeof fw === 'string' ? fw : undefined,
        summary: parseSummary(req.headers['x-crash-summary']),
        data: req.body,
      });
      ctx.log.warn({ device_id: deviceId, coredump_id: id, size: req.body.length }, 'coredump recebido');
      return reply.code(201).send({ id });
    },
  );
}
