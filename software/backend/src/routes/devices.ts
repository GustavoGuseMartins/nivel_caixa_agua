import type { FastifyInstance } from 'fastify';

import type { Ctx } from '../services/context.js';
import * as devices from '../services/devices.js';

const params = {
  type: 'object',
  required: ['device_id'],
  properties: { device_id: { type: 'string', pattern: devices.DEVICE_ID_RE.source } },
} as const;

type P = { Params: { device_id: string } };

export async function deviceRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  app.addHook('onRequest', app.authenticate);

  app.post('/v1/devices/claim-tokens', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) =>
    reply.code(201).send(await devices.issueClaimToken(ctx, req.userId)),
  );

  app.get('/v1/devices', async (req) => devices.listDevices(ctx, req.userId));

  app.get<P>('/v1/devices/:device_id', { schema: { params } }, async (req) =>
    devices.getDevice(ctx, req.userId, req.params.device_id),
  );

  app.patch<P & { Body: { name: string } }>(
    '/v1/devices/:device_id',
    {
      schema: {
        params,
        body: {
          type: 'object',
          required: ['name'],
          properties: { name: { type: 'string', minLength: 1, maxLength: 60 } },
          additionalProperties: false,
        },
      },
    },
    async (req) => devices.renameDevice(ctx, req.userId, req.params.device_id, req.body.name),
  );

  app.delete<P>('/v1/devices/:device_id', { schema: { params } }, async (req, reply) => {
    await devices.unclaimDevice(ctx, req.userId, req.params.device_id);
    return reply.code(204).send();
  });

  app.get<P>('/v1/devices/:device_id/config', { schema: { params } }, async (req) =>
    devices.getConfig(ctx, req.userId, req.params.device_id),
  );

  // O corpo é validado pelo JSON Schema de contracts/ dentro do serviço (422).
  app.put<P & { Body: unknown }>('/v1/devices/:device_id/config', { schema: { params } }, async (req) =>
    devices.putConfig(ctx, req.userId, req.params.device_id, req.body),
  );

  app.post<P & { Body: { cmd: string } }>(
    '/v1/devices/:device_id/commands',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        params,
        body: {
          type: 'object',
          required: ['cmd'],
          properties: { cmd: { type: 'string', enum: [...devices.COMMANDS] } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) =>
      reply.code(202).send(await devices.sendCommand(ctx, req.userId, req.params.device_id, req.body.cmd)),
  );

  app.get<P & { Querystring: { from?: string; to?: string; resolution?: string } }>(
    '/v1/devices/:device_id/telemetry',
    { schema: { params } },
    async (req) => devices.telemetryHistory(ctx, req.userId, req.params.device_id, req.query),
  );

  app.get<P & { Querystring: { limit?: string } }>(
    '/v1/devices/:device_id/alerts',
    { schema: { params } },
    async (req) => devices.listAlerts(ctx, req.userId, req.params.device_id, Number(req.query.limit ?? 50)),
  );
}
