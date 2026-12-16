/** Envio de push. Produção: FCM (firebase-admin). Dev/testes: log/memória. */

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, string>;
}

export interface PushResult {
  /** Tokens que o provedor declarou inválidos (devem ser apagados). */
  invalidTokens: string[];
}

export interface PushSender {
  send(tokens: string[], msg: PushMessage): Promise<PushResult>;
}

export class LogPushSender implements PushSender {
  constructor(private readonly log: (msg: string) => void = console.log) {}

  async send(tokens: string[], msg: PushMessage): Promise<PushResult> {
    this.log(`[push] ${tokens.length} destino(s): ${msg.title} — ${msg.body}`);
    return { invalidTokens: [] };
  }
}

export class MemoryPushSender implements PushSender {
  readonly sent: Array<{ tokens: string[]; msg: PushMessage }> = [];
  invalid = new Set<string>();

  async send(tokens: string[], msg: PushMessage): Promise<PushResult> {
    this.sent.push({ tokens, msg });
    return { invalidTokens: tokens.filter((t) => this.invalid.has(t)) };
  }
}

const INVALID_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
  'messaging/invalid-argument',
]);

/**
 * FCM HTTP v1 via firebase-admin (dependência opcional, carregada sob
 * demanda). Android e iOS (APNs via FCM) usam o mesmo caminho.
 */
export async function createFcmSender(serviceAccountFile: string): Promise<PushSender> {
  const { readFile } = await import('node:fs/promises');
  const app = await import('firebase-admin/app');
  const messaging = await import('firebase-admin/messaging');
  const credentials = JSON.parse(await readFile(serviceAccountFile, 'utf8'));
  const fb = app.initializeApp({ credential: app.cert(credentials) }, 'nivel');
  const m = messaging.getMessaging(fb);

  return {
    async send(tokens, msg) {
      if (tokens.length === 0) return { invalidTokens: [] };
      const res = await m.sendEachForMulticast({
        tokens,
        notification: { title: msg.title, body: msg.body },
        data: msg.data,
        android: { priority: 'high', notification: { channelId: 'alerts' } },
        apns: { payload: { aps: { sound: 'default' } } },
      });
      const invalidTokens: string[] = [];
      res.responses.forEach((r, i) => {
        if (!r.success && r.error && INVALID_CODES.has(r.error.code)) invalidTokens.push(tokens[i]!);
      });
      return { invalidTokens };
    },
  };
}
