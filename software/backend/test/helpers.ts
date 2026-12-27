/**
 * Infra de testes de integração: Postgres real (DATABASE_URL_TEST ou
 * DATABASE_URL). Sem banco configurado, os testes de integração são pulados.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { claimProof } from '../src/auth/claimProof.js';
import { buildApp } from '../src/app.js';
import { MemoryBroker } from '../src/broker/port.js';
import type { AppConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Db } from '../src/db/pool.js';
import { MemoryPushSender } from '../src/push/sender.js';
import { registerIdentity } from '../src/services/identities.js';

export const TEST_DB_URL = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;
export const hasDb = Boolean(TEST_DB_URL);

export function testConfig(over: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    publicBaseUrl: 'http://localhost:3000',
    databaseUrl: TEST_DB_URL ?? '',
    jwtSecret: 'test-secret-test-secret-test-secret!!',
    accessTokenTtlS: 900,
    refreshTokenTtlDays: 60,
    claimTokenTtlMin: 15,
    mqttUrl: 'mqtt://localhost:1883',
    deviceMqttUri: 'mqtts://mqtt.example.com:8883',
    firmwareDir: mkdtempSync(join(tmpdir(), 'nivel-fw-')),
    adminToken: 'admin-token-123',
    offlineAfterMin: 60,
    ...over,
  };
}

let shared: Db | null = null;

export async function getDb(): Promise<Db> {
  if (!shared) {
    shared = createPool(TEST_DB_URL!);
    await migrate(shared);
  }
  return shared;
}

export async function resetDb(db: Db): Promise<void> {
  await db.query(`TRUNCATE users, refresh_tokens, push_tokens, claim_tokens, devices, device_configs,
    telemetry, alert_state, alerts, firmware_releases, device_identities CASCADE`);
  await registerIdentity(db, DEVICE, CLAIM_KEY);
}

export async function closeDb(): Promise<void> {
  await shared?.end();
  shared = null;
}

/** Relógio controlável. */
export function clock(start = Date.parse('2026-03-10T18:00:00Z')) {
  let t = start;
  return {
    now: () => t,
    set: (v: number) => {
      t = v;
    },
    advance: (ms: number) => {
      t += ms;
    },
  };
}

export async function makeApp(over: Partial<AppConfig> = {}) {
  const db = await getDb();
  const broker = new MemoryBroker();
  const push = new MemoryPushSender();
  const clk = clock();
  const { app, ctx } = await buildApp(
    { db, config: testConfig(over), broker, push, now: clk.now },
    { rateLimit: false },
  );
  await app.ready();
  return { app, ctx, db, broker, push, clk };
}

export const DEVICE = 'esp32c3_a0b1c2d3e4f5';
/** Chave de fábrica do DEVICE (bytes 0 a 31, a mesma do vetor de teste do contrato). */
export const CLAIM_KEY = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

/** Corpo do claim como o firmware envia. */
export function claimBody(claimToken: string, deviceId = DEVICE, key = CLAIM_KEY) {
  return {
    device_id: deviceId,
    claim_token: claimToken,
    fw_version: '0.1.0',
    proof: claimProof(key, deviceId, claimToken),
  };
}

export function telemetry(over: Record<string, unknown> = {}) {
  return {
    device_id: DEVICE,
    timestamp: 1773154800, // 2026-03-10T15:00:00Z
    distance_mm: 600,
    level_pct: 50,
    rssi: -60,
    sensor_status: 'OK',
    fw_version: '0.1.0',
    event: 'periodic',
    seq: 1,
    boot_count: 3,
    ...over,
  };
}
