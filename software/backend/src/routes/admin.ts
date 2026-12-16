import { timingSafeEqual } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import { HttpError, type Ctx } from '../services/context.js';
import { getCoredumpData, listCoredumps } from '../services/coredumps.js';
import { insertRelease } from '../services/firmware.js';

/** Operação (publicar firmware, baixar coredumps). Desativado sem ADMIN_TOKEN. */
export async function adminRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const expected = ctx.config.adminToken;
  if (!expected) return;

  app.addHook('onRequest', async (req) => {
    const got = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const a = Buffer.from(got);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, 'UNAUTHORIZED');
  });

  app.post<{ Body: { version: string; channel: string; url: string; sha256: string; size: number } }>(
    '/v1/admin/firmware-releases',
    {
      schema: {
        body: {
          type: 'object',
          required: ['version', 'channel', 'url', 'sha256', 'size'],
          properties: {
            version: { type: 'string', maxLength: 32 },
            channel: { type: 'string', enum: ['stable', 'beta'] },
            url: { type: 'string', maxLength: 255 },
            sha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' },
            size: { type: 'integer', minimum: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      await insertRelease(ctx.db, req.body);
      return reply.code(201).send({ ok: true });
    },
  );

  app.get<{ Params: { id: string } }>('/v1/admin/devices/:id/coredumps', async (req) =>
    listCoredumps(ctx.db, req.params.id),
  );

  app.get<{ Params: { id: string } }>(
    '/v1/admin/coredumps/:id',
    { schema: { params: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } } } },
    async (req, reply) => {
      const c = await getCoredumpData(ctx.db, req.params.id);
      if (!c) throw new HttpError(404, 'NOT_FOUND');
      return reply
        .header('content-type', 'application/octet-stream')
        .header('content-disposition', `attachment; filename="coredump-${c.device_id}-${req.params.id}.bin"`)
        .send(c.data);
    },
  );
}
