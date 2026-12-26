/**
 * Porta para o broker MQTT. Produção: MqttBroker (mqtt.js + dynamic
 * security do Mosquitto). Testes: MemoryBroker.
 */

export interface PublishOptions {
  qos?: 0 | 1;
  retain?: boolean;
}

/** Broker fora do ar ou sem resposta (a API responde 503). */
export class BrokerUnavailableError extends Error {
  constructor(message = 'broker MQTT indisponível') {
    super(message);
  }
}

export interface BrokerPort {
  /** Conectado para enviar e receber. */
  isConnected(): boolean;
  /** Cria/atualiza a credencial MQTT do dispositivo (username = client id = device_id). */
  upsertDeviceCredentials(deviceId: string, secret: string): Promise<void>;
  /** Remove a credencial e derruba sessões abertas. */
  removeDevice(deviceId: string): Promise<void>;
  publish(topic: string, payload: string, opts?: PublishOptions): Promise<void>;
}

export const TOPIC_PREFIX = 'v1/devices';

export const topics = {
  config: (id: string) => `${TOPIC_PREFIX}/${id}/config`,
  cmd: (id: string) => `${TOPIC_PREFIX}/${id}/cmd`,
  status: (id: string) => `${TOPIC_PREFIX}/${id}/status`,
};

export type InboundKind = 'telemetry' | 'status' | 'config/ack' | 'cmd/ack';

/** v1/devices/{id}/{kind} -> partes, ou null se não reconhecido. */
export function parseTopic(topic: string): { deviceId: string; kind: InboundKind } | null {
  const m = /^v1\/devices\/([a-z0-9]+_[0-9a-f]{12})\/(telemetry|status|config\/ack|cmd\/ack)$/.exec(topic);
  if (!m) return null;
  return { deviceId: m[1]!, kind: m[2] as InboundKind };
}

export interface PublishedMessage {
  topic: string;
  payload: string;
  qos: 0 | 1;
  retain: boolean;
}

/** Implementação em memória, para testes. */
export class MemoryBroker implements BrokerPort {
  readonly credentials = new Map<string, string>();
  readonly published: PublishedMessage[] = [];
  readonly retained = new Map<string, string>();
  /** Simula o broker fora do ar. */
  down = false;

  isConnected(): boolean {
    return !this.down;
  }

  private assertUp(): void {
    if (this.down) throw new BrokerUnavailableError();
  }

  async upsertDeviceCredentials(deviceId: string, secret: string): Promise<void> {
    this.assertUp();
    this.credentials.set(deviceId, secret);
  }

  async removeDevice(deviceId: string): Promise<void> {
    this.assertUp();
    this.credentials.delete(deviceId);
  }

  async publish(topic: string, payload: string, opts: PublishOptions = {}): Promise<void> {
    this.assertUp();
    const msg = { topic, payload, qos: opts.qos ?? 1, retain: opts.retain ?? false };
    this.published.push(msg);
    if (msg.retain) {
      if (payload === '') this.retained.delete(topic);
      else this.retained.set(topic, payload);
    }
  }
}
