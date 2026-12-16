/**
 * Ponte MQTT de produção (mqtt.js) com administração de credenciais via
 * plugin *dynamic security* do Mosquitto 2 ($CONTROL/dynamic-security/v1).
 *
 * Cada dispositivo vira um cliente dynsec (username = client id = device_id)
 * com um papel próprio, "device-{id}", de tópicos literais: um aparelho só
 * publica e assina sob v1/devices/{seu id}/. (O dynsec do Mosquitto 2.0.x
 * não substitui %u/%c nas ACLs — verificado com 2.0.18 — por isso não há
 * um papel "device" compartilhado.)
 */
import { randomUUID } from 'node:crypto';

import mqtt, { type MqttClient } from 'mqtt';

import { parseTopic, type BrokerPort, type InboundKind, type PublishOptions } from './port.js';

const CONTROL_TOPIC = '$CONTROL/dynamic-security/v1';
const RESPONSE_TOPIC = `${CONTROL_TOPIC}/response`;

export const deviceRoleName = (deviceId: string): string => `device-${deviceId}`;

/** ACLs do papel de um dispositivo (ver docs/mqtt_topics.md). */
export function deviceAcls(deviceId: string) {
  const base = `v1/devices/${deviceId}`;
  return [
    { acltype: 'publishClientSend', topic: `${base}/telemetry`, allow: true },
    { acltype: 'publishClientSend', topic: `${base}/status`, allow: true },
    { acltype: 'publishClientSend', topic: `${base}/config/ack`, allow: true },
    { acltype: 'publishClientSend', topic: `${base}/cmd/ack`, allow: true },
    { acltype: 'subscribeLiteral', topic: `${base}/config`, allow: true },
    { acltype: 'subscribeLiteral', topic: `${base}/cmd`, allow: true },
  ];
}

export const BACKEND_ROLE = 'nivel-backend';

/** O backend publica config/cmd (e limpa retidos de status) e lê tudo de v1/devices. */
export const BACKEND_ROLE_ACLS = [
  { acltype: 'publishClientSend', topic: 'v1/devices/+/config', allow: true },
  { acltype: 'publishClientSend', topic: 'v1/devices/+/cmd', allow: true },
  { acltype: 'publishClientSend', topic: 'v1/devices/+/status', allow: true },
  { acltype: 'subscribePattern', topic: 'v1/devices/#', allow: true },
  { acltype: 'publishClientReceive', topic: 'v1/devices/#', allow: true },
] as const;

export const INBOUND_SUBSCRIPTIONS = [
  'v1/devices/+/telemetry',
  'v1/devices/+/status',
  'v1/devices/+/config/ack',
  'v1/devices/+/cmd/ack',
];

export type InboundHandler = (
  deviceId: string,
  kind: InboundKind,
  payload: Buffer,
  retained: boolean,
) => Promise<unknown>;

interface DynsecResponse {
  command: string;
  error?: string;
  correlationData?: string;
  data?: unknown;
}

interface Logger {
  info: (o: object, m?: string) => void;
  warn: (o: object, m?: string) => void;
  error: (o: object, m?: string) => void;
}

export class MqttBroker implements BrokerPort {
  private client!: MqttClient;
  private readonly pending = new Map<string, (r: DynsecResponse) => void>();
  /** Fila por dispositivo: mensagens do mesmo aparelho são processadas em ordem. */
  private readonly chains = new Map<string, Promise<unknown>>();

  constructor(
    private readonly url: string,
    private readonly opts: { username?: string; password?: string; clientId?: string },
    private readonly log: Logger,
    private readonly onInbound?: InboundHandler,
  ) {}

  async connect(): Promise<void> {
    this.client = mqtt.connect(this.url, {
      username: this.opts.username,
      password: this.opts.password,
      clientId: this.opts.clientId ?? `nivel-backend-${randomUUID().slice(0, 8)}`,
      // Sessão persistente: telemetria QoS 1 enviada com o backend fora do
      // ar fica enfileirada no broker.
      clean: false,
      reconnectPeriod: 2000,
      connectTimeout: 10_000,
    });
    this.client.on('message', (topic, payload, packet) => this.route(topic, payload, packet.retain));
    this.client.on('error', (err) => this.log.error({ err }, 'mqtt: erro'));
    this.client.on('reconnect', () => this.log.warn({}, 'mqtt: reconectando'));
    this.client.on('connect', (ack) => {
      this.log.info({ sessionPresent: ack.sessionPresent }, 'mqtt: conectado');
      const subs = [RESPONSE_TOPIC, ...(this.onInbound ? INBOUND_SUBSCRIPTIONS : [])];
      this.client.subscribe(subs, { qos: 1 }, (err) => {
        if (err) this.log.error({ err }, 'mqtt: falha ao assinar');
      });
    });
    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => reject(err);
      this.client.once('connect', () => {
        this.client.off('error', onErr);
        resolve();
      });
      this.client.once('error', onErr);
    });
    // Garante que a assinatura das respostas dynsec já valeu.
    await this.client.subscribeAsync(RESPONSE_TOPIC, { qos: 1 });
  }

  async close(): Promise<void> {
    await this.client?.endAsync();
    await Promise.allSettled([...this.chains.values()]);
  }

  private route(topic: string, payload: Buffer, retained: boolean): void {
    if (topic === RESPONSE_TOPIC) {
      this.onControlResponse(payload);
      return;
    }
    const t = parseTopic(topic);
    if (!t || !this.onInbound) return;
    const handler = this.onInbound;
    const prev = this.chains.get(t.deviceId) ?? Promise.resolve();
    const next = prev
      .then(() => handler(t.deviceId, t.kind, payload, retained))
      .catch((err) => this.log.error({ err, topic }, 'mqtt: falha ao processar mensagem'))
      .finally(() => {
        if (this.chains.get(t.deviceId) === next) this.chains.delete(t.deviceId);
      });
    this.chains.set(t.deviceId, next);
  }

  private onControlResponse(payload: Buffer): void {
    let body: { responses?: DynsecResponse[] };
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      return;
    }
    for (const r of body.responses ?? []) {
      const cb = r.correlationData ? this.pending.get(r.correlationData) : undefined;
      if (cb) {
        this.pending.delete(r.correlationData!);
        cb(r);
      }
    }
  }

  /** Envia um comando dynsec e aguarda a resposta correlacionada. */
  async control(command: Record<string, unknown>, timeoutMs = 5000): Promise<DynsecResponse> {
    const correlationData = randomUUID();
    const res = new Promise<DynsecResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(correlationData);
        reject(new Error(`dynsec: sem resposta para ${String(command.command)}`));
      }, timeoutMs);
      this.pending.set(correlationData, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
    });
    await this.client.publishAsync(
      CONTROL_TOPIC,
      JSON.stringify({ commands: [{ ...command, correlationData }] }),
      { qos: 1 },
    );
    return res;
  }

  private async controlOk(command: Record<string, unknown>, tolerate: RegExp | null = null): Promise<void> {
    const r = await this.control(command);
    if (r.error && !(tolerate && tolerate.test(r.error))) {
      throw new Error(`dynsec ${r.command}: ${r.error}`);
    }
  }

  /**
   * Assina os tópicos dos dispositivos. A conta do backend já deve ter o
   * papel "nivel-backend" (criado por scripts/mqtt-init.ts — ver
   * dynsecFile.ts para o motivo de não criá-lo aqui).
   */
  async ensureReady(): Promise<void> {
    if (!this.onInbound) return;
    const granted = await this.client.subscribeAsync(INBOUND_SUBSCRIPTIONS, { qos: 1 }).catch((err: unknown) => {
      const g = (err as { packet?: { granted?: number[] } }).packet?.granted;
      if (g) return g.map((qos) => ({ qos }));
      throw err;
    });
    if (granted.some((g) => g.qos === 128)) {
      throw new Error('broker recusou a assinatura de v1/devices: a conta do backend precisa do papel nivel-backend');
    }
  }

  /** Cria/atualiza papel e cliente do dispositivo (idempotente). */
  async upsertDeviceCredentials(deviceId: string, secret: string): Promise<void> {
    const rolename = deviceRoleName(deviceId);
    await this.controlOk({ command: 'createRole', rolename }, /already exists/i);
    const cur = await this.control({ command: 'getRole', rolename });
    const have = new Set(
      ((cur.data as { role?: { acls?: Array<{ acltype: string; topic: string }> } } | undefined)?.role?.acls ?? []).map(
        (a) => `${a.acltype} ${a.topic}`,
      ),
    );
    for (const acl of deviceAcls(deviceId)) {
      if (have.has(`${acl.acltype} ${acl.topic}`)) continue;
      await this.controlOk({ command: 'addRoleACL', rolename, ...acl, priority: 0 });
    }

    const r = await this.control({
      command: 'createClient',
      username: deviceId,
      password: secret,
      clientid: deviceId,
      roles: [{ rolename }],
    });
    if (!r.error) return;
    if (!/already exists/i.test(r.error)) throw new Error(`dynsec createClient: ${r.error}`);
    // Re-vínculo: troca a senha; o broker derruba a sessão com a credencial antiga.
    await this.controlOk({ command: 'setClientPassword', username: deviceId, password: secret });
  }

  async removeDevice(deviceId: string): Promise<void> {
    await this.controlOk({ command: 'deleteClient', username: deviceId }, /not found/i);
    await this.controlOk({ command: 'deleteRole', rolename: deviceRoleName(deviceId) }, /not found/i);
  }

  async publish(topic: string, payload: string, opts: PublishOptions = {}): Promise<void> {
    await this.client.publishAsync(topic, payload, { qos: opts.qos ?? 1, retain: opts.retain ?? false });
  }
}
