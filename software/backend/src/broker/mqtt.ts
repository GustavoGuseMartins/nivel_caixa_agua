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

import { BrokerUnavailableError, parseTopic, type BrokerPort, type InboundKind, type PublishOptions } from './port.js';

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

const RESPONSE_TIMEOUT_MS = 5000;

/** Rejeita com BrokerUnavailableError se `p` não terminar a tempo. */
async function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new BrokerUnavailableError(`${what}: sem resposta do broker`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Duas conexões com a mesma conta:
 *  - `client`: publicações e comandos dynsec;
 *  - `inbound`: mensagens dos dispositivos, com sessão persistente. O PUBACK
 *    só sai depois que a mensagem foi gravada, o que segura a leitura do
 *    socket — por isso ela não divide a conexão com as respostas dynsec.
 */
export class MqttBroker implements BrokerPort {
  private client!: MqttClient;
  private inbound?: MqttClient;
  private readonly pending = new Map<string, (r: DynsecResponse) => void>();
  private processing: Promise<void> = Promise.resolve();
  private retryTimer?: NodeJS.Timeout;
  private closing = false;

  constructor(
    private readonly url: string,
    private readonly opts: { username?: string; password?: string; clientId?: string; retryMs?: number },
    private readonly log: Logger,
    private readonly onInbound?: InboundHandler,
    /** Erros passageiros (ex.: banco fora do ar): a mensagem não é confirmada e volta depois. */
    private readonly isTransient: (err: unknown) => boolean = () => false,
  ) {}

  async connect(): Promise<void> {
    const clientId = this.opts.clientId ?? `nivel-backend-${randomUUID().slice(0, 8)}`;
    this.client = this.open(`${clientId}-ctl`, true, [RESPONSE_TOPIC]);
    this.client.on('message', (topic, payload) => {
      if (topic === RESPONSE_TOPIC) this.onControlResponse(payload);
    });
    await this.firstConnect(this.client);
    // Garante que a assinatura das respostas dynsec já valeu.
    await this.client.subscribeAsync(RESPONSE_TOPIC, { qos: 1 });

    if (!this.onInbound) return;
    // Sessão persistente: telemetria QoS 1 enviada com o backend fora do ar
    // fica enfileirada no broker.
    this.inbound = this.open(clientId, false, INBOUND_SUBSCRIPTIONS);
    this.inbound.handleMessage = (packet, done) => {
      const client = this.inbound!;
      this.processing = this.handle(packet.topic.toString(), packet.payload as Buffer, packet.retain).then((ok) => {
        if (ok) done();
        else this.redeliverLater(client);
      });
    };
    await this.firstConnect(this.inbound);
  }

  private open(clientId: string, clean: boolean, subs: string[]): MqttClient {
    const c = mqtt.connect(this.url, {
      username: this.opts.username,
      password: this.opts.password,
      clientId,
      clean,
      reconnectPeriod: 2000,
      connectTimeout: 10_000,
    });
    c.on('error', (err) => this.log.error({ err, clientId }, 'mqtt: erro'));
    c.on('reconnect', () => this.log.warn({ clientId }, 'mqtt: reconectando'));
    c.on('connect', (ack) => {
      this.log.info({ clientId, sessionPresent: ack.sessionPresent }, 'mqtt: conectado');
      c.subscribe(subs, { qos: 1 }, (err) => {
        if (err) this.log.error({ err, clientId }, 'mqtt: falha ao assinar');
      });
    });
    return c;
  }

  private firstConnect(c: MqttClient): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const onErr = (err: Error) => reject(err);
      c.once('connect', () => {
        c.off('error', onErr);
        resolve();
      });
      c.once('error', onErr);
    });
  }

  isConnected(): boolean {
    return Boolean(this.client?.connected) && (!this.onInbound || Boolean(this.inbound?.connected));
  }

  async close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.retryTimer);
    await this.processing;
    await this.inbound?.endAsync();
    await this.client?.endAsync(!this.client.connected);
  }

  /** Processa uma mensagem de dispositivo. false = não confirmar (o broker reenvia). */
  private async handle(topic: string, payload: Buffer, retained: boolean): Promise<boolean> {
    const t = parseTopic(topic);
    if (!t || !this.onInbound) return true;
    try {
      await this.onInbound(t.deviceId, t.kind, payload, retained);
      return true;
    } catch (err) {
      const retry = this.isTransient(err);
      this.log.error({ err, topic, retry }, 'mqtt: falha ao processar mensagem');
      return !retry;
    }
  }

  /**
   * Sem PUBACK, o broker só reenvia numa conexão nova: derruba a atual depois
   * de uma pausa. As mensagens esperam na sessão persistente, em ordem.
   */
  private redeliverLater(client: MqttClient): void {
    if (this.closing) return;
    const stream = client.stream;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(() => stream.destroy(), this.opts.retryMs ?? 5000);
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

  /** Publica já ou falha: nada fica na fila do cliente para sair atrasado. */
  private async send(topic: string, payload: string, opts: { qos: 0 | 1; retain?: boolean }): Promise<void> {
    if (!this.client?.connected) throw new BrokerUnavailableError();
    await withTimeout(this.client.publishAsync(topic, payload, opts), RESPONSE_TIMEOUT_MS, `publicação em ${topic}`);
  }

  /** Envia um comando dynsec e aguarda a resposta correlacionada. */
  async control(command: Record<string, unknown>, timeoutMs = RESPONSE_TIMEOUT_MS): Promise<DynsecResponse> {
    const correlationData = randomUUID();
    const res = new Promise<DynsecResponse>((resolve) => this.pending.set(correlationData, resolve));
    try {
      await this.send(CONTROL_TOPIC, JSON.stringify({ commands: [{ ...command, correlationData }] }), { qos: 1 });
      return await withTimeout(res, timeoutMs, `dynsec ${String(command.command)}`);
    } finally {
      this.pending.delete(correlationData);
    }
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
    if (!this.inbound) return;
    const granted = await this.inbound.subscribeAsync(INBOUND_SUBSCRIPTIONS, { qos: 1 }).catch((err: unknown) => {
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
    await this.send(topic, payload, { qos: opts.qos ?? 1, retain: opts.retain ?? false });
  }
}
