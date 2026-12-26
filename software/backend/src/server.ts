/** Processo de produção: HTTP + ponte MQTT + jobs. */
import { MqttBroker } from './broker/mqtt.js';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { migrate } from './db/migrate.js';
import { createPool, isTransientDbError } from './db/pool.js';
import { startJobs } from './jobs/index.js';
import { createFcmSender, LogPushSender, type PushSender } from './push/sender.js';
import { handleInbound } from './services/ingest.js';
import type { Ctx } from './services/context.js';

const config = loadConfig();
const db = createPool(config.databaseUrl, (err) => console.error('banco: conexão perdida:', err.message));
await migrate(db, (m) => console.log(m));

// O handler MQTT precisa do contexto completo, que só existe após o buildApp.
let ctxRef: Ctx | null = null;
const broker = new MqttBroker(
  config.mqttUrl,
  { username: config.mqttUsername, password: config.mqttPassword, clientId: 'nivel-backend' },
  {
    info: (o, m) => ctxRef?.log.info(o, m),
    warn: (o, m) => ctxRef?.log.warn(o, m),
    error: (o, m) => ctxRef?.log.error(o, m),
  },
  async (deviceId, kind, payload, retained) => {
    if (ctxRef) await handleInbound(ctxRef, deviceId, kind, payload, retained);
  },
  isTransientDbError,
);

let push: PushSender = new LogPushSender();
if (config.fcmServiceAccountFile) {
  push = await createFcmSender(config.fcmServiceAccountFile);
}

const { app, ctx } = await buildApp(
  { db, config, broker, push, now: () => Date.now() },
  { logger: { level: process.env.LOG_LEVEL ?? 'info' }, trustProxy: true },
);
ctxRef = ctx;
if (!config.fcmServiceAccountFile) ctx.log.warn('FCM não configurado: push apenas no log');

await broker.connect();
await broker.ensureReady();
const jobs = startJobs(ctx);

await app.listen({ port: config.port, host: '0.0.0.0' });

async function shutdown(signal: string): Promise<void> {
  ctx.log.info({ signal }, 'encerrando');
  jobs.stop();
  await app.close();
  await broker.close();
  await db.end();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
