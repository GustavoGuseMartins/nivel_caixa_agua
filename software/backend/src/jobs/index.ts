/** Jobs periódicos em processo (uma instância do backend no V0). */
import { checkOfflineDevices } from '../services/ingest.js';
import { republishPendingConfigs } from '../services/devices.js';
import type { Ctx } from '../services/context.js';

export function startJobs(ctx: Ctx, everyMs = 60_000): { stop: () => void } {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const n = await checkOfflineDevices(ctx);
      if (n) ctx.log.info({ n }, 'alertas de offline emitidos');
    } catch (err) {
      ctx.log.error({ err }, 'job offline falhou');
    }
    try {
      const n = await republishPendingConfigs(ctx);
      if (n) ctx.log.info({ n }, 'configs pendentes reenviadas');
    } catch (err) {
      ctx.log.error({ err }, 'job de config falhou');
    }
    running = false;
  };
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return { stop: () => clearInterval(timer) };
}
