import { timingSafeEqual } from 'node:crypto';

import type { FastifyInstance } from 'fastify';

import { HttpError, type Ctx } from '../services/context.js';
import { getCoredumpData, listCoredumps } from '../services/coredumps.js';

/**
 * Operação (baixar coredumps). Desativado sem ADMIN_TOKEN. Publicar e retirar
 * firmware só pela CLI, que confere a assinatura e exige acesso ao servidor.
 */
export async function adminRoutes(app: FastifyInstance, ctx: Ctx): Promise<void> {
  const expected = ctx.config.adminToken;
  if (!expected) return;

  app.addHook('onRequest', async (req) => {
    const got = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? '';
    const a = Buffer.from(got);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new HttpError(401, 'UNAUTHORIZED');
  });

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
