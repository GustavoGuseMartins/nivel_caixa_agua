/**
 * Ponta a ponta com um Mosquitto 2 real (plugin dynamic security):
 * vínculo -> credencial dynsec -> dispositivo publica -> backend grava.
 * Verifica também o isolamento por ACL com %u. Pulado sem o binário
 * `mosquitto` ou sem banco.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';

import mqtt, { type MqttClient } from 'mqtt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';
import { buildDynsecConfig } from '../src/broker/dynsecFile.js';
import { MqttBroker } from '../src/broker/mqtt.js';
import { isTransientDbError } from '../src/db/pool.js';
import { MemoryPushSender } from '../src/push/sender.js';
import { handleInbound } from '../src/services/ingest.js';
import type { Ctx } from '../src/services/context.js';
import { claimBody, closeDb, DEVICE, getDb, hasDb, resetDb, telemetry, testConfig } from './helpers.js';

const PLUGIN = process.env.MOSQUITTO_DYNSEC_PLUGIN ?? '/usr/lib/x86_64-linux-gnu/mosquitto_dynamic_security.so';

function which(bin: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${bin}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const hasMosquitto = which('mosquitto') && existsSync(PLUGIN);

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => resolve(p));
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => Promise<T | undefined | null | false>, ms = 5000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timeout');
    await sleep(50);
  }
}

function connectDevice(url: string, username: string, password: string): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const c = mqtt.connect(url, { username, password, clientId: username, reconnectPeriod: 0, connectTimeout: 3000 });
    c.once('connect', () => resolve(c));
    c.once('error', (e) => {
      c.end(true);
      reject(e);
    });
  });
}

/** Códigos do SUBACK (o mqtt.js 5 lança exceção quando algum é 128). */
async function subCodes(c: MqttClient, topics: string[]): Promise<number[]> {
  try {
    return (await c.subscribeAsync(topics, { qos: 1 })).map((g) => g.qos);
  } catch (err) {
    const granted = (err as { packet?: { granted?: number[] } }).packet?.granted;
    if (!granted) throw err;
    return granted;
  }
}

describe.skipIf(!hasMosquitto || !hasDb)('e2e com Mosquitto + dynsec', () => {
  let proc: ChildProcess;
  let url: string;
  let bridge: MqttBroker;
  let ctx: Ctx;
  let access: string;
  /** Simula o banco fora do ar para a ingestão. */
  let dbDown = false;
  let app: Awaited<ReturnType<typeof buildApp>>['app'];

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nivel-mosq-'));
    const port = await freePort();
    url = `mqtt://127.0.0.1:${port}`;
    // Mesmo gerador usado no deploy (scripts/mqtt-init.ts).
    writeFileSync(join(dir, 'dynsec.json'), JSON.stringify(buildDynsecConfig({ username: 'admin', password: 'admin-pw' })));
    writeFileSync(
      join(dir, 'mosquitto.conf'),
      [
        `listener ${port} 127.0.0.1`,
        'allow_anonymous false',
        'persistence false',
        `plugin ${PLUGIN}`,
        `plugin_opt_config_file ${join(dir, 'dynsec.json')}`,
        // Como root o Mosquitto trocaria para o usuário "mosquitto", que não lê o diretório temporário.
        `user ${userInfo().username}`,
        '',
      ].join('\n'),
    );
    proc = spawn('mosquitto', ['-c', join(dir, 'mosquitto.conf')], { stdio: 'ignore' });
    await waitFor(async () => {
      try {
        const c = await connectDevice(url, 'admin', 'admin-pw');
        c.end(true);
        return true;
      } catch {
        return false;
      }
    });

    const db = await getDb();
    await resetDb(db);
    let ctxRef: Ctx | null = null;
    const quiet = { info: () => {}, warn: () => {}, error: () => {} };
    bridge = new MqttBroker(url, { username: 'admin', password: 'admin-pw', clientId: 'nivel-backend-test', retryMs: 200 }, quiet, async (id, kind, payload, retained) => {
      if (dbDown) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      if (ctxRef) await handleInbound(ctxRef, id, kind, payload, retained);
    }, isTransientDbError);
    await bridge.connect();
    await bridge.ensureReady();

    const built = await buildApp(
      { db, config: testConfig({ deviceMqttUri: url }), broker: bridge, push: new MemoryPushSender(), now: () => Date.now() },
      { rateLimit: false },
    );
    app = built.app;
    ctx = built.ctx;
    ctxRef = ctx;

    const reg = await app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email: 'e2e@example.com', password: 'senha-forte-1', name: 'E2E' },
    });
    access = JSON.parse(reg.body).access_token;
  }, 20_000);

  afterAll(async () => {
    await app?.close();
    await bridge?.close();
    proc?.kill('SIGTERM');
    await closeDb();
  });

  it('vínculo cria credencial; dispositivo recebe a config retida e publica telemetria', async () => {
    const ct = await app.inject({ method: 'POST', url: '/v1/devices/claim-tokens', headers: { authorization: `Bearer ${access}` } });
    const claim = await app.inject({
      method: 'POST',
      url: '/v1/device-api/claim',
      payload: claimBody(JSON.parse(ct.body).claim_token),
    });
    expect(claim.statusCode).toBe(200);
    const { device_secret, mqtt_uri } = JSON.parse(claim.body);
    expect(mqtt_uri).toBe(url);

    await expect(connectDevice(url, DEVICE, 'senha-errada')).rejects.toThrow();

    const dev = await connectDevice(url, DEVICE, device_secret);
    const got: Record<string, string> = {};
    dev.on('message', (topic, payload) => {
      got[topic] = payload.toString();
    });
    expect(await subCodes(dev, [`v1/devices/${DEVICE}/config`, `v1/devices/${DEVICE}/cmd`])).toEqual([1, 1]);
    const cfg = await waitFor(async () => got[`v1/devices/${DEVICE}/config`]);
    expect(JSON.parse(cfg).config_version).toBe(1);

    // Isolamento: não pode assinar tópicos de outro aparelho nem o curinga.
    expect(await subCodes(dev, ['v1/devices/esp32c3_ffffffffffff/config', 'v1/devices/#'])).toEqual([128, 128]);

    await dev.publishAsync(`v1/devices/${DEVICE}/status`, JSON.stringify({ state: 'online', fw_version: '0.1.0' }), {
      qos: 1,
      retain: true,
    });
    const now = Math.floor(Date.now() / 1000);
    await dev.publishAsync(`v1/devices/${DEVICE}/telemetry`, JSON.stringify(telemetry({ timestamp: now })), { qos: 1 });
    // Tentativa de publicar como outro aparelho: o broker descarta (ACL).
    await dev.publishAsync(
      'v1/devices/esp32c3_ffffffffffff/telemetry',
      JSON.stringify(telemetry({ device_id: 'esp32c3_ffffffffffff', timestamp: now })),
      { qos: 1 },
    );

    const row = await waitFor(async () => {
      const r = await ctx.db.query('SELECT device_id, level_pct FROM telemetry');
      return r.rowCount ? r.rows : null;
    });
    expect(row).toEqual([{ device_id: DEVICE, level_pct: 50 }]);
    await waitFor(async () => {
      const r = await ctx.db.query(`SELECT connection_state FROM devices WHERE device_id = $1`, [DEVICE]);
      return r.rows[0]?.connection_state === 'online';
    });

    // Comando chega ao aparelho e o ack volta.
    const cmd = await app.inject({
      method: 'POST',
      url: `/v1/devices/${DEVICE}/commands`,
      headers: { authorization: `Bearer ${access}` },
      payload: { cmd: 'measure_now' },
    });
    expect(cmd.statusCode).toBe(202);
    const c = await waitFor(async () => got[`v1/devices/${DEVICE}/cmd`]);
    expect(JSON.parse(c)).toMatchObject({ cmd: 'measure_now' });

    // Re-vínculo troca a senha: a antiga deixa de valer.
    const ct2 = await app.inject({ method: 'POST', url: '/v1/devices/claim-tokens', headers: { authorization: `Bearer ${access}` } });
    const claim2 = await app.inject({
      method: 'POST',
      url: '/v1/device-api/claim',
      payload: claimBody(JSON.parse(ct2.body).claim_token),
    });
    expect(claim2.statusCode).toBe(200);
    dev.end(true);
    await expect(connectDevice(url, DEVICE, device_secret)).rejects.toThrow();
    const dev2 = await connectDevice(url, DEVICE, JSON.parse(claim2.body).device_secret);
    dev2.end(true);

    // Banco fora do ar: a leitura não é confirmada ao broker e entra quando ele volta.
    dbDown = true;
    const dev3 = await connectDevice(url, DEVICE, JSON.parse(claim2.body).device_secret);
    await dev3.publishAsync(`v1/devices/${DEVICE}/telemetry`, JSON.stringify(telemetry({ timestamp: now + 1, seq: 77 })), { qos: 1 });
    await dev3.publishAsync(`v1/devices/${DEVICE}/telemetry`, JSON.stringify(telemetry({ timestamp: now + 2, seq: 78 })), { qos: 1 });
    await sleep(600);
    const seqs = async () => (await ctx.db.query('SELECT seq FROM telemetry WHERE seq >= 77 ORDER BY received_at, seq')).rows.map((r) => r.seq);
    expect(await seqs()).toEqual([]);
    dbDown = false;
    await waitFor(async () => (await seqs()).length === 2, 10_000);
    expect(await seqs()).toEqual([77, 78]);
    dev3.end(true);

    // Desvincular revoga a credencial.
    const del = await app.inject({ method: 'DELETE', url: `/v1/devices/${DEVICE}`, headers: { authorization: `Bearer ${access}` } });
    expect(del.statusCode).toBe(204);
    await expect(connectDevice(url, DEVICE, JSON.parse(claim2.body).device_secret)).rejects.toThrow();

    // Broker cai: o vínculo falha com 503, sem consumir o token nem derrubar o processo.
    const ct3 = await app.inject({ method: 'POST', url: '/v1/devices/claim-tokens', headers: { authorization: `Bearer ${access}` } });
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200);
    proc.kill('SIGKILL');
    await waitFor(async () => !bridge.isConnected());
    const down = await app.inject({ method: 'POST', url: '/v1/device-api/claim', payload: claimBody(JSON.parse(ct3.body).claim_token) });
    expect(down.statusCode).toBe(503);
    expect(JSON.parse(down.body).error).toBe('BROKER_UNAVAILABLE');
    expect((await ctx.db.query('SELECT 1 FROM claim_tokens WHERE used_at IS NULL')).rowCount).toBe(1);
    expect((await ctx.db.query('SELECT 1 FROM devices')).rowCount).toBe(0);
    const health = await app.inject({ method: 'GET', url: '/healthz' });
    expect(health.statusCode).toBe(503);
    expect(JSON.parse(health.body)).toEqual({ ok: false, db: true, mqtt: false });
  }, 40_000);
});
