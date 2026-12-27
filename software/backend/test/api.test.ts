import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { KEEP_PER_DEVICE, storeCoredump } from '../src/services/coredumps.js';
import { claimProof } from '../src/auth/claimProof.js';
import { isTransientDbError } from '../src/db/pool.js';
import { republishPendingConfigs } from '../src/services/devices.js';
import { insertRelease, withdrawRelease } from '../src/services/firmware.js';
import { registerIdentity } from '../src/services/identities.js';
import { checkOfflineDevices, handleInbound } from '../src/services/ingest.js';
import { claimBody, CLAIM_KEY, closeDb, DEVICE, hasDb, makeApp, resetDb, telemetry } from './helpers.js';

type T = Awaited<ReturnType<typeof makeApp>>;

describe.skipIf(!hasDb)('API + ingestão (Postgres real)', () => {
  let t: T;

  beforeEach(async () => {
    t = await makeApp();
    await resetDb(t.db);
  });
  afterAll(async () => {
    await t?.app.close();
    await closeDb();
  });

  const json = (r: { body: string }) => JSON.parse(r.body);

  async function register(email = 'ana@example.com') {
    const r = await t.app.inject({
      method: 'POST',
      url: '/v1/auth/register',
      payload: { email, password: 'senha-forte-1', name: 'Ana' },
    });
    expect(r.statusCode).toBe(201);
    return json(r) as { access_token: string; refresh_token: string };
  }

  const auth = (tok: string) => ({ authorization: `Bearer ${tok}` });

  async function claimToken(access: string): Promise<string> {
    const ct = await t.app.inject({ method: 'POST', url: '/v1/devices/claim-tokens', headers: auth(access) });
    expect(ct.statusCode).toBe(201);
    return json(ct).claim_token;
  }

  const postClaim = (payload: Record<string, unknown>) =>
    t.app.inject({ method: 'POST', url: '/v1/device-api/claim', payload });

  async function claim(access: string) {
    const r = await postClaim(claimBody(await claimToken(access)));
    expect(r.statusCode).toBe(200);
    return json(r) as { device_secret: string; mqtt_uri: string };
  }

  const ingest = (over: Record<string, unknown> = {}) =>
    handleInbound(t.ctx, DEVICE, 'telemetry', Buffer.from(JSON.stringify(telemetry(over))));

  describe('eco além do fundo da caixa', () => {
    it('vira OUT_OF_RANGE sem nível e nunca alerta de nível baixo', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await ingest({ seq: 1, timestamp: 1773154800, distance_mm: 600 });
      // Calibração padrão: vazio em 1000 mm. O aparelho mandou "0 %, OK".
      const r = await ingest({ seq: 2, timestamp: 1773155400, distance_mm: 1400, level_pct: 0 });
      expect(r).toMatchObject({ status: 'stored', alerts: [] });
      const dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev).toMatchObject({ level_pct: null, sensor_status: 'OUT_OF_RANGE' });
    });
  });

  describe('auth', () => {
    it('registro, e-mail duplicado (sem diferenciar caixa), login', async () => {
      await register();
      const dup = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/register',
        payload: { email: 'ANA@example.com', password: 'outra-senha-1', name: 'A' },
      });
      expect(dup.statusCode).toBe(409);
      const bad = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: 'ana@example.com', password: 'errada-123' },
      });
      expect(bad.statusCode).toBe(401);
      const ok = await t.app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: 'Ana@Example.com', password: 'senha-forte-1' },
      });
      expect(ok.statusCode).toBe(200);
      const me = await t.app.inject({ method: 'GET', url: '/v1/me', headers: auth(json(ok).access_token) });
      expect(json(me)).toMatchObject({ email: 'ana@example.com', name: 'Ana' });
    });

    it('refresh com rotação; reuso revoga todas as sessões', async () => {
      const tk = await register();
      const r1 = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refresh_token: tk.refresh_token } });
      expect(r1.statusCode).toBe(200);
      const next = json(r1).refresh_token as string;
      const reuse = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refresh_token: tk.refresh_token } });
      expect(reuse.statusCode).toBe(401);
      const after = await t.app.inject({ method: 'POST', url: '/v1/auth/refresh', payload: { refresh_token: next } });
      expect(after.statusCode).toBe(401);
    });

    it('rotas protegidas exigem token', async () => {
      expect((await t.app.inject({ method: 'GET', url: '/v1/devices' })).statusCode).toBe(401);
      expect(
        (await t.app.inject({ method: 'GET', url: '/v1/devices', headers: auth('lixo') })).statusCode,
      ).toBe(401);
    });
  });

  describe('vínculo', () => {
    it('emite credencial, cria config padrão e publica retida', async () => {
      const { access_token } = await register();
      const res = await claim(access_token);
      expect(res.mqtt_uri).toBe('mqtts://mqtt.example.com:8883');
      expect(t.broker.credentials.get(DEVICE)).toBe(res.device_secret);
      const retained = JSON.parse(t.broker.retained.get(`v1/devices/${DEVICE}/config`)!);
      expect(retained.config_version).toBe(1);

      const list = await t.app.inject({ method: 'GET', url: '/v1/devices', headers: auth(access_token) });
      expect(json(list)).toHaveLength(1);
      expect(json(list)[0]).toMatchObject({ device_id: DEVICE, level_pct: null, online: false });
    });

    it('token inválido, expirado ou usado por outro aparelho', async () => {
      const { access_token } = await register();
      const token = await claimToken(access_token);
      expect((await postClaim(claimBody(token))).statusCode).toBe(200);

      const other = 'esp32c3_ffffffffffff';
      const otherKey = Buffer.alloc(32, 9);
      await registerIdentity(t.db, other, otherKey);
      expect((await postClaim(claimBody(token, other, otherKey))).statusCode).toBe(410);
      expect((await postClaim(claimBody('x'.repeat(32)))).statusCode).toBe(401);

      const late = await claimToken(access_token);
      t.clk.advance(16 * 60_000);
      expect((await postClaim(claimBody(late))).statusCode).toBe(410);
    });

    it('resposta perdida: o mesmo aparelho repete o pedido e recebe um segredo novo', async () => {
      const { access_token } = await register();
      const body = claimBody(await claimToken(access_token));
      const first = json(await postClaim(body));
      await ingest();
      const again = await postClaim(body);
      expect(again.statusCode).toBe(200);
      expect(json(again).device_secret).not.toBe(first.device_secret);
      expect(t.broker.credentials.get(DEVICE)).toBe(json(again).device_secret);
      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(1);

      // Depois do desvínculo o token usado não religa o aparelho.
      await t.app.inject({ method: 'DELETE', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) });
      expect((await postClaim(body)).statusCode).toBe(410);
    });

    it('prova de posse: vetor do contrato', () => {
      expect(claimProof(CLAIM_KEY, DEVICE, 'token-de-teste-0123456789')).toBe(
        '76544ce115231c0e5a64c877ad2b7d78af684adb088bee6f53f61b064a5c2f1c',
      );
    });

    it('saber o MAC não basta: sem a chave do aparelho o vínculo é recusado e nada muda', async () => {
      const ana = await register('ana@example.com');
      const { device_secret } = await claim(ana.access_token);
      await ingest();
      const bia = await register('bia@example.com');
      const token = await claimToken(bia.access_token);
      const good = claimBody(token);

      const { proof: _omit, ...withoutProof } = good;
      expect((await postClaim(withoutProof)).statusCode).toBe(400);
      const forged = await postClaim(claimBody(token, DEVICE, Buffer.alloc(32, 7)));
      expect(forged.statusCode).toBe(403);
      expect(json(forged).error).toBe('INVALID_DEVICE_PROOF');
      // Prova capturada de outro token não serve.
      const replay = await postClaim({ ...good, proof: claimBody(await claimToken(bia.access_token)).proof });
      expect(replay.statusCode).toBe(403);
      // Aparelho desconhecido responde igual.
      const unknown = await postClaim(claimBody(token, 'esp32c3_ffffffffffff'));
      expect(json(unknown).error).toBe('INVALID_DEVICE_PROOF');

      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(1);
      expect(t.broker.credentials.get(DEVICE)).toBe(device_secret);
      expect(json(await t.app.inject({ method: 'GET', url: '/v1/devices', headers: auth(ana.access_token) }))).toHaveLength(1);
    });

    it('aparelho de outra conta: 409 mesmo com prova válida; libera quando o dono desvincula', async () => {
      const ana = await register('ana@example.com');
      const { device_secret } = await claim(ana.access_token);
      await ingest();
      const bia = await register('bia@example.com');
      expect(
        (await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(bia.access_token) })).statusCode,
      ).toBe(404);

      const body = claimBody(await claimToken(bia.access_token));
      const taken = await postClaim(body);
      expect(taken.statusCode).toBe(409);
      expect(json(taken).error).toBe('DEVICE_ALREADY_CLAIMED');
      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(1);
      expect(t.broker.credentials.get(DEVICE)).toBe(device_secret);

      const del = await t.app.inject({ method: 'DELETE', url: `/v1/devices/${DEVICE}`, headers: auth(ana.access_token) });
      expect(del.statusCode).toBe(204);
      // O erro não consumiu o token da Bia, e ela não herda o histórico.
      expect((await postClaim(body)).statusCode).toBe(200);
      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(0);
      expect(json(await t.app.inject({ method: 'GET', url: '/v1/devices', headers: auth(ana.access_token) }))).toEqual([]);
    });

    it('primeiro vínculo disputado por duas contas ao mesmo tempo: só uma ganha', async () => {
      const ana = await claimToken((await register('ana@example.com')).access_token);
      const bia = await claimToken((await register('bia@example.com')).access_token);
      const res = await Promise.all([postClaim(claimBody(ana)), postClaim(claimBody(bia))]);
      expect(res.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    });

    it('conta apagada: novo dono não herda os dados', async () => {
      const ana = await register('ana@example.com');
      await claim(ana.access_token);
      await ingest();
      await t.db.query("DELETE FROM users WHERE email = 'ana@example.com'");
      const bia = await register('bia@example.com');
      await claim(bia.access_token);
      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(0);
    });

    it('broker fora do ar: 503 e o token continua válido', async () => {
      const { access_token } = await register();
      const body = claimBody(await claimToken(access_token));
      t.broker.down = true;
      const r = await postClaim(body);
      expect(r.statusCode).toBe(503);
      expect(json(r).error).toBe('BROKER_UNAVAILABLE');
      expect((await t.db.query('SELECT 1 FROM devices')).rowCount).toBe(0);
      t.broker.down = false;
      expect((await postClaim(body)).statusCode).toBe(200);
    });

    it('desvincular apaga dados e revoga a credencial', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await ingest();
      const del = await t.app.inject({ method: 'DELETE', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) });
      expect(del.statusCode).toBe(204);
      expect(t.broker.credentials.has(DEVICE)).toBe(false);
      expect(t.broker.retained.has(`v1/devices/${DEVICE}/config`)).toBe(false);
      expect((await t.db.query('SELECT 1 FROM telemetry')).rowCount).toBe(0);
      expect((await ingest({ seq: 9 })).status).toBe('ignored');
    });
  });

  describe('ingestão', () => {
    it('grava, recalcula o nível com a config do backend e deduplica', async () => {
      const { access_token } = await register();
      await claim(access_token);
      // Calibração padrão: vazio 1000, cheio 200 -> 600 mm = 50 %
      expect(await ingest({ level_pct: 47 })).toMatchObject({ status: 'stored' });
      expect(await ingest({ level_pct: 47 })).toEqual({ status: 'duplicate' });
      const row = (await t.db.query('SELECT level_pct, device_level_pct, extra FROM telemetry')).rows[0];
      expect(row).toMatchObject({ level_pct: 50, device_level_pct: 47, extra: null });

      const dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev).toMatchObject({ level_pct: 50, sensor_status: 'OK', rssi: -60, online: true, fw_version: '0.1.0' });
    });

    it('rejeita payload inválido ou com device_id diferente do tópico', async () => {
      const { access_token } = await register();
      await claim(access_token);
      expect((await ingest({ level_pct: 0, sensor_status: 'SENSOR_TIMEOUT' })).status).toBe('rejected');
      expect((await ingest({ device_id: 'esp32c3_ffffffffffff' })).status).toBe('rejected');
      expect((await handleInbound(t.ctx, DEVICE, 'telemetry', Buffer.from('{oops'))).status).toBe('rejected');
    });

    it('timestamp nulo ou no futuro usa a hora de recebimento', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await ingest({ timestamp: null, seq: 1 });
      const future = Math.floor(t.clk.now() / 1000) + 3600;
      await ingest({ timestamp: future, seq: 2 });
      const rows = (await t.db.query('SELECT ts, extra FROM telemetry ORDER BY seq')).rows;
      expect(rows[0].ts.getTime()).toBe(t.clk.now());
      expect(rows[1].ts.getTime()).toBe(t.clk.now());
      expect(rows[1].extra).toMatchObject({ device_timestamp: future });
    });

    it('nível baixo gera alerta + push; leitura atrasada não reavalia nem sobrescreve', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await t.app.inject({
        method: 'POST',
        url: '/v1/me/push-tokens',
        headers: auth(access_token),
        payload: { token: 'fcm-token-1', platform: 'android' },
      });
      t.clk.set(1773155400_000);
      await ingest({ seq: 1 });
      const low = await ingest({ seq: 2, timestamp: 1773155400, distance_mm: 900, level_pct: 12.5, event: 'critical', critical_reasons: ['LOW_LEVEL'] });
      expect(low.status === 'stored' && low.alerts.map((a) => a.type)).toEqual(['LOW_LEVEL']);
      expect(t.push.sent).toHaveLength(1);
      expect(t.push.sent[0]!.tokens).toEqual(['fcm-token-1']);
      expect(t.push.sent[0]!.msg.title).toBe('Nível baixo');

      // Leitura do buffer offline (anterior à última): histórico sim, alerta não.
      const late = await ingest({ seq: 3, timestamp: 1773154900, distance_mm: 950 });
      expect(late).toMatchObject({ status: 'stored', late: true, alerts: [] });
      const dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev.level_pct).toBe(12.5);

      const alerts = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}/alerts`, headers: auth(access_token) }));
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({ type: 'LOW_LEVEL', level_pct: 12.5 });

      // Token inválido é removido no próximo envio.
      t.push.invalid.add('fcm-token-1');
      t.clk.set(1773157200_000);
      await ingest({ seq: 4, timestamp: 1773156000, sensor_status: 'SENSOR_TIMEOUT', distance_mm: null, level_pct: null });
      await ingest({ seq: 5, timestamp: 1773156600, sensor_status: 'SENSOR_TIMEOUT', distance_mm: null, level_pct: null });
      await ingest({ seq: 6, timestamp: 1773157200, sensor_status: 'SENSOR_TIMEOUT', distance_mm: null, level_pct: null });
      expect(t.push.sent.at(-1)!.msg.title).toBe('Falha no sensor');
      expect((await t.db.query('SELECT 1 FROM push_tokens')).rowCount).toBe(0);
    });

    it('status: online/offline (LWT); status retido não conta como "visto agora"', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"online","fw_version":"0.1.1"}'), true);
      let dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev).toMatchObject({ connection_state: 'online', last_seen_at: null, online: false, fw_version: '0.1.1' });
      await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"online"}'));
      dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev.online).toBe(true);
      await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"offline"}'));
      dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev).toMatchObject({ connection_state: 'offline', online: false });
      expect((await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"zzz"}'))).status).toBe('rejected');
    });

    it('job de offline: alerta uma vez e "reconectado" na volta', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await ingest();
      t.clk.advance(59 * 60_000);
      expect(await checkOfflineDevices(t.ctx)).toBe(0);
      t.clk.advance(2 * 60_000);
      expect(await checkOfflineDevices(t.ctx)).toBe(1);
      expect(await checkOfflineDevices(t.ctx)).toBe(0);
      const back = await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"online"}'));
      expect(back.status === 'stored' && back.alerts.map((a) => a.type)).toEqual(['DEVICE_BACK_ONLINE']);
      const types = (await t.db.query('SELECT type FROM alerts ORDER BY created_at')).rows.map((r) => r.type);
      expect(types).toEqual(['DEVICE_OFFLINE', 'DEVICE_BACK_ONLINE']);
    });
  });

  describe('robustez', () => {
    it('buffer offline: leitura velha não vira alerta de agora; a primeira atual avisa', async () => {
      const { access_token } = await register();
      await claim(access_token);
      const now = t.clk.now() / 1000;
      const low = { distance_mm: 950 };
      const old = await ingest({ seq: 1, timestamp: now - 3 * 3600, ...low });
      expect(old).toMatchObject({ status: 'stored', alerts: [] });
      const fresh = await ingest({ seq: 2, timestamp: now, ...low });
      expect(fresh.status === 'stored' && fresh.alerts.map((a) => a.type)).toEqual(['LOW_LEVEL']);
    });

    it('desligado pelo botão não gera alerta de sem conexão', async () => {
      const { access_token } = await register();
      await claim(access_token);
      await ingest();
      await handleInbound(t.ctx, DEVICE, 'status', Buffer.from('{"state":"shutdown"}'));
      t.clk.advance(3 * 3600_000);
      expect(await checkOfflineDevices(t.ctx)).toBe(0);
    });

    it('config salva com o broker fora do ar é reenviada pelo job, uma vez', async () => {
      const { access_token } = await register();
      await claim(access_token);
      const url = `/v1/devices/${DEVICE}/config`;
      const cfg = json(await t.app.inject({ method: 'GET', url, headers: auth(access_token) }));
      t.broker.down = true;
      const put = await t.app.inject({ method: 'PUT', url, headers: auth(access_token), payload: { ...cfg, hysteresis_pct: 7 } });
      expect(put.statusCode).toBe(200);
      expect(await republishPendingConfigs(t.ctx)).toBe(0);
      t.broker.down = false;
      expect(await republishPendingConfigs(t.ctx)).toBe(1);
      expect(JSON.parse(t.broker.retained.get(`v1/devices/${DEVICE}/config`)!)).toMatchObject({ config_version: 2, hysteresis_pct: 7 });
      expect(await republishPendingConfigs(t.ctx)).toBe(0);
    });

    it('sair da conta remove o token de push, mesmo longo', async () => {
      const { access_token } = await register();
      const token = `abc:${'APA91b_-'.repeat(30)}`;
      const add = await t.app.inject({ method: 'POST', url: '/v1/me/push-tokens', headers: auth(access_token), payload: { token, platform: 'android' } });
      expect(add.statusCode).toBe(204);
      const del = await t.app.inject({ method: 'DELETE', url: `/v1/me/push-tokens/${encodeURIComponent(token)}`, headers: auth(access_token) });
      expect(del.statusCode).toBe(204);
      expect((await t.db.query('SELECT 1 FROM push_tokens')).rowCount).toBe(0);
    });

    it('distingue banco fora do ar de erro da própria mensagem', async () => {
      const err = await t.db.query('SELECT 1/0').catch((e: unknown) => e);
      expect(isTransientDbError(err)).toBe(false);
      expect(isTransientDbError(new TypeError('x'))).toBe(false);
      expect(isTransientDbError(Object.assign(new Error(), { code: '57P01' }))).toBe(true);
      expect(isTransientDbError(new Error('Connection terminated unexpectedly'))).toBe(true);
    });
  });

  describe('configuração e comandos', () => {
    it('PUT com concorrência otimista, validação e ack', async () => {
      const { access_token } = await register();
      await claim(access_token);
      const url = `/v1/devices/${DEVICE}/config`;
      const cfg = json(await t.app.inject({ method: 'GET', url, headers: auth(access_token) }));
      const next = {
        ...cfg,
        calibration: { d_empty_mm: 1100, d_full_mm: 300 },
        geometry: { type: 'frustum', a_mm: 950, b_mm: 1230, nominal_liters: 1000 },
        abnormal_drop: { enabled: true, threshold_pct: 6, night_window_start: '01:00', night_window_end: '05:00' },
      };
      const put = await t.app.inject({ method: 'PUT', url, headers: auth(access_token), payload: next });
      expect(put.statusCode).toBe(200);
      expect(json(put).config_version).toBe(2);
      expect(JSON.parse(t.broker.retained.get(`v1/devices/${DEVICE}/config`)!).config_version).toBe(2);

      const stale = await t.app.inject({ method: 'PUT', url, headers: auth(access_token), payload: next });
      expect(stale.statusCode).toBe(409);

      const inverted = await t.app.inject({
        method: 'PUT',
        url,
        headers: auth(access_token),
        payload: { ...next, config_version: 2, calibration: { d_empty_mm: 300, d_full_mm: 1100 } },
      });
      expect(inverted.statusCode).toBe(422);
      expect(json(inverted).details[0]).toContain('d_empty_mm');
      const extra = await t.app.inject({
        method: 'PUT',
        url,
        headers: auth(access_token),
        payload: { ...next, config_version: 2, unknown_field: 1 },
      });
      expect(extra.statusCode).toBe(422);

      await handleInbound(t.ctx, DEVICE, 'config/ack', Buffer.from('{"config_version":2,"ok":true}'));
      // Volume calculado com a geometria: 700 mm com cal 1100/300 = metade da altura.
      await ingest({ distance_mm: 700 });
      const dev = json(await t.app.inject({ method: 'GET', url: `/v1/devices/${DEVICE}`, headers: auth(access_token) }));
      expect(dev).toMatchObject({ config_version: 2, config_acked_version: 2, config_error: null, level_pct: 50 });
      expect(dev.volume_l).toBeCloseTo(327.4, 0);
    });

    it('comandos só com o aparelho online', async () => {
      const { access_token } = await register();
      await claim(access_token);
      const url = `/v1/devices/${DEVICE}/commands`;
      const off = await t.app.inject({ method: 'POST', url, headers: auth(access_token), payload: { cmd: 'reboot' } });
      expect(off.statusCode).toBe(409);
      await ingest();
      const ok = await t.app.inject({ method: 'POST', url, headers: auth(access_token), payload: { cmd: 'measure_now' } });
      expect(ok.statusCode).toBe(202);
      const pub = t.broker.published.at(-1)!;
      expect(pub).toMatchObject({ topic: `v1/devices/${DEVICE}/cmd`, retain: false, qos: 1 });
      expect(JSON.parse(pub.payload)).toEqual({ id: json(ok).id, cmd: 'measure_now' });
      const bad = await t.app.inject({ method: 'POST', url, headers: auth(access_token), payload: { cmd: 'rm -rf' } });
      expect(bad.statusCode).toBe(400);
    });
  });

  describe('histórico', () => {
    it('raw e agregado por hora', async () => {
      const { access_token } = await register();
      await claim(access_token);
      const base = 1773154800; // 15:00Z
      // 6 leituras a cada 10 min a partir de 15:00Z, nível 50 -> 75 %
      for (let i = 0; i < 6; i++) {
        await ingest({ seq: i, timestamp: base + i * 600, distance_mm: 600 - i * 40 });
      }
      await ingest({ seq: 99, timestamp: base + 3600, sensor_status: 'OUT_OF_RANGE', distance_mm: null, level_pct: null });
      const q = (res: string, from = '2026-03-10T14:00:00Z', to = '2026-03-10T17:00:00Z') =>
        t.app.inject({
          method: 'GET',
          url: `/v1/devices/${DEVICE}/telemetry?from=${from}&to=${to}&resolution=${res}`,
          headers: auth(access_token),
        });
      const raw = json(await q('raw'));
      expect(raw.points).toHaveLength(7);
      expect(raw.points.at(-1)).toMatchObject({ level_pct: null, sensor_status: 'OUT_OF_RANGE' });
      const hourly = json(await q('1h'));
      expect(hourly.points).toHaveLength(2);
      expect(hourly.points[0]).toMatchObject({
        t: '2026-03-10T15:00:00.000Z',
        level_min_pct: 50,
        level_max_pct: 75,
        sensor_status: 'OK',
      });
      expect(hourly.points[0].level_pct).toBeCloseTo(62.5, 1);
      expect(hourly.points[1]).toMatchObject({ level_pct: null, sensor_status: 'OUT_OF_RANGE' });
      const daily = json(await q('1d', '2026-03-09T00:00:00Z', '2026-03-12T00:00:00Z'));
      // Dia local de São Paulo começa às 03:00Z.
      expect(daily.points[0].t).toBe('2026-03-10T03:00:00.000Z');
      expect((await q('raw', '2026-03-01T00:00:00Z', '2026-03-10T00:00:00Z')).statusCode).toBe(400);
      expect((await q('5m')).statusCode).toBe(400);
    });
  });

  describe('OTA', () => {
    it('dispositivo autentica e recebe a maior versão do canal; versão retirada deixa de ser oferecida', async () => {
      const { access_token } = await register();
      const { device_secret } = await claim(access_token);
      const basic = (s: string) => ({ authorization: `Basic ${Buffer.from(`${DEVICE}:${s}`).toString('base64')}` });
      const latest = (s = device_secret, ch = '') =>
        t.app.inject({ method: 'GET', url: `/v1/device-api/firmware/latest${ch}`, headers: basic(s) });

      expect((await latest()).statusCode).toBe(204);
      expect((await latest('errado')).statusCode).toBe(401);

      const sha = 'a'.repeat(64);
      const add = (version: string, channel: string) =>
        insertRelease(t.db, { version, channel, url: `https://fw.example.com/${version}.bin`, sha256: sha, size: 1000 });
      await add('0.2.0', 'stable');
      await add('0.10.0', 'stable');
      await add('0.11.0-beta.9', 'beta');
      await add('0.11.0-beta.10', 'beta');

      expect(json(await latest())).toMatchObject({ version: '0.10.0', sha256: sha, size: 1000 });
      expect(json(await latest(device_secret, '?channel=beta')).version).toBe('0.11.0-beta.10');

      expect(await withdrawRelease(t.db, '0.10.0', 'stable')).toBe(true);
      expect(await withdrawRelease(t.db, '0.10.0', 'stable')).toBe(false);
      expect(json(await latest()).version).toBe('0.2.0');
      await expect(add('0.10.0', 'stable')).rejects.toMatchObject({ code: 'VERSION_WITHDRAWN' });

      // Publicar por HTTP, sem conferir assinatura, não existe mais.
      const http = await t.app.inject({
        method: 'POST',
        url: '/v1/admin/firmware-releases',
        headers: { authorization: 'Bearer admin-token-123' },
        payload: { version: '9.9.9', channel: 'stable', url: 'https://evil.example.com/x.bin', sha256: sha, size: 1 },
      });
      expect(http.statusCode).toBe(404);
    });
  });

  describe('coredump', () => {
    it('dispositivo envia; admin lista e baixa; guarda só os mais recentes', async () => {
      const { access_token } = await register();
      const { device_secret } = await claim(access_token);
      const basic = { authorization: `Basic ${Buffer.from(`${DEVICE}:${device_secret}`).toString('base64')}` };
      const admin = { authorization: 'Bearer admin-token-123' };
      const upload = (body: Buffer, headers: Record<string, string> = {}) =>
        t.app.inject({
          method: 'POST',
          url: '/v1/device-api/coredump',
          headers: { ...basic, 'content-type': 'application/octet-stream', ...headers },
          payload: body,
        });

      const dump = Buffer.from([0x7f, 0x45, 0x4c, 0x46, 1, 2, 3, 0, 255]);
      const summary = JSON.stringify({ exc_task: 'main', exc_pc: '0x42001234', mcause: 7, 'bad key': 'x' });
      const r = await upload(dump, { 'x-fw-version': '0.1.0', 'x-crash-summary': summary });
      expect(r.statusCode).toBe(201);

      expect((await upload(dump, { authorization: 'Basic eDp5' })).statusCode).toBe(401);
      expect((await upload(Buffer.alloc(0))).statusCode).toBe(400);
      expect((await upload(Buffer.alloc(200 * 1024))).statusCode).toBe(413);

      const list = json(await t.app.inject({ method: 'GET', url: `/v1/admin/devices/${DEVICE}/coredumps`, headers: admin }));
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        fw_version: '0.1.0',
        size: dump.length,
        summary: { exc_task: 'main', exc_pc: '0x42001234', mcause: 7 },
      });
      expect(list[0].summary['bad key']).toBeUndefined();

      const dl = await t.app.inject({ method: 'GET', url: `/v1/admin/coredumps/${list[0].id}`, headers: admin });
      expect(dl.statusCode).toBe(200);
      expect(dl.rawPayload.equals(dump)).toBe(true);
      expect((await t.app.inject({ method: 'GET', url: `/v1/admin/coredumps/${list[0].id}` })).statusCode).toBe(401);

      // Um aparelho em laço de crash não enche o banco: 5 envios por hora.
      expect((await upload(Buffer.from([1]), { 'x-crash-summary': 'não é json' })).statusCode).toBe(201);
      expect((await upload(Buffer.from([2]))).statusCode).toBe(429);

      for (let i = 0; i < 6; i++) await storeCoredump(t.db, DEVICE, { fwVersion: 'lixo', summary: null, data: Buffer.from([i]) });
      const after = json(await t.app.inject({ method: 'GET', url: `/v1/admin/devices/${DEVICE}/coredumps`, headers: admin }));
      expect(after).toHaveLength(KEEP_PER_DEVICE);
      expect(after.every((c: { summary: unknown; fw_version: unknown }) => c.summary === null && c.fw_version === null)).toBe(true);
    });
  });
});

