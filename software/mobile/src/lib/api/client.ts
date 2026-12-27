/**
 * Cliente HTTP da API. Guarda o par de tokens num TokenStore (SecureStore no
 * app, memória nos testes), renova o access token em 401 uma única vez
 * (requisições concorrentes compartilham a mesma renovação) e avisa
 * `onSessionLost` quando o servidor recusa o refresh token. Falta de rede ou
 * servidor fora do ar durante a renovação não encerra a sessão.
 */
import type {
  Alert,
  Command,
  DeviceConfig,
  DeviceSummary,
  Me,
  Resolution,
  TelemetryResponse,
  Tokens,
} from './types';

export interface TokenStore {
  get(): Promise<Tokens | null>;
  set(tokens: Tokens | null): Promise<void>;
}

export class MemoryTokenStore implements TokenStore {
  constructor(private tokens: Tokens | null = null) {}
  async get() {
    return this.tokens;
  }
  async set(t: Tokens | null) {
    this.tokens = t;
  }
}

/** Erro da API com o código do contrato (`{ error, message, details }`). */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: string[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Sem conexão / servidor fora do ar. */
export class NetworkError extends Error {
  constructor(cause: unknown) {
    super('Sem conexão com o servidor.');
    this.name = 'NetworkError';
    (this as { cause?: unknown }).cause = cause;
  }
}

type FetchFn = typeof fetch;

interface RequestOpts {
  method?: string;
  body?: unknown;
  auth?: boolean;
  query?: Record<string, string | number | undefined>;
}

export class ApiClient {
  private refreshing: Promise<boolean> | null = null;

  constructor(
    readonly baseUrl: string,
    private readonly store: TokenStore,
    private readonly opts: { fetch?: FetchFn; onSessionLost?: () => void; timeoutMs?: number } = {},
  ) {}

  private get fetchFn(): FetchFn {
    return this.opts.fetch ?? fetch;
  }

  private url(path: string, query?: RequestOpts['query']): string {
    const base = this.baseUrl.replace(/\/$/, '');
    const qs = Object.entries(query ?? {})
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
      .join('&');
    return `${base}${path}${qs ? `?${qs}` : ''}`;
  }

  private async raw(path: string, o: RequestOpts, token: string | null): Promise<Response> {
    const headers: Record<string, string> = { accept: 'application/json' };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 15_000);
    try {
      return await this.fetchFn(this.url(path, o.query), {
        method: o.method ?? 'GET',
        headers,
        body: o.body === undefined ? undefined : JSON.stringify(o.body),
        signal: ctrl.signal,
      });
    } catch (err) {
      throw new NetworkError(err);
    } finally {
      clearTimeout(timer);
    }
  }

  private async parse<T>(res: Response): Promise<T> {
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let body: unknown;
    try {
      body = text ? JSON.parse(text) : undefined;
    } catch {
      body = undefined;
    }
    if (!res.ok) {
      const b = (body ?? {}) as { error?: string; message?: string; details?: string[] };
      throw new ApiError(res.status, b.error ?? `HTTP_${res.status}`, b.message ?? res.statusText, b.details);
    }
    return body as T;
  }

  async request<T>(path: string, o: RequestOpts = {}): Promise<T> {
    const auth = o.auth ?? true;
    if (!auth) return this.parse<T>(await this.raw(path, o, null));

    const tokens = await this.store.get();
    if (!tokens) {
      this.opts.onSessionLost?.();
      throw new ApiError(401, 'UNAUTHORIZED', 'Sessão expirada.');
    }
    let res = await this.raw(path, o, tokens.access_token);
    if (res.status === 401) {
      const ok = await this.refreshOnce(tokens.refresh_token);
      if (!ok) {
        this.opts.onSessionLost?.();
        throw new ApiError(401, 'UNAUTHORIZED', 'Sessão expirada.');
      }
      const fresh = await this.store.get();
      res = await this.raw(path, o, fresh?.access_token ?? null);
    }
    return this.parse<T>(res);
  }

  /**
   * Uma renovação por vez; quem chegar durante ela espera o mesmo resultado.
   * false = o servidor recusou. Falha de rede ou do servidor é lançada.
   */
  private refreshOnce(refreshToken: string): Promise<boolean> {
    this.refreshing ??= (async () => {
      try {
        // Outra requisição pode já ter renovado enquanto esta esperava.
        const cur = await this.store.get();
        if (cur && cur.refresh_token !== refreshToken) return true;
        const res = await this.raw('/v1/auth/refresh', { method: 'POST', body: { refresh_token: refreshToken } }, null);
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          await this.store.set(null);
          return false;
        }
        // 5xx, 429...: o servidor não recusou o token; o chamador tenta depois.
        await this.store.set(await this.parse<Tokens>(res));
        return true;
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  // ---------------------------------------------------------------- auth
  async login(email: string, password: string): Promise<void> {
    const t = await this.request<Tokens>('/v1/auth/login', { method: 'POST', auth: false, body: { email, password } });
    await this.store.set(t);
  }

  async register(name: string, email: string, password: string): Promise<void> {
    const t = await this.request<Tokens>('/v1/auth/register', {
      method: 'POST',
      auth: false,
      body: { name, email, password },
    });
    await this.store.set(t);
  }

  async logout(): Promise<void> {
    const t = await this.store.get();
    await this.store.set(null);
    if (t) {
      await this.request('/v1/auth/logout', {
        method: 'POST',
        auth: false,
        body: { refresh_token: t.refresh_token },
      }).catch(() => undefined);
    }
  }

  async hasSession(): Promise<boolean> {
    return (await this.store.get()) !== null;
  }

  me() {
    return this.request<Me>('/v1/me');
  }

  registerPushToken(token: string, platform: 'android' | 'ios') {
    return this.request<void>('/v1/me/push-tokens', { method: 'POST', body: { token, platform } });
  }

  deletePushToken(token: string) {
    return this.request<void>(`/v1/me/push-tokens/${encodeURIComponent(token)}`, { method: 'DELETE' });
  }

  // ------------------------------------------------------------- devices
  createClaimToken() {
    return this.request<{ claim_token: string; expires_at: string }>('/v1/devices/claim-tokens', { method: 'POST' });
  }

  listDevices() {
    return this.request<DeviceSummary[]>('/v1/devices');
  }

  getDevice(id: string) {
    return this.request<DeviceSummary>(`/v1/devices/${id}`);
  }

  renameDevice(id: string, name: string) {
    return this.request<DeviceSummary>(`/v1/devices/${id}`, { method: 'PATCH', body: { name } });
  }

  deleteDevice(id: string) {
    return this.request<void>(`/v1/devices/${id}`, { method: 'DELETE' });
  }

  getConfig(id: string) {
    return this.request<DeviceConfig>(`/v1/devices/${id}/config`);
  }

  /** `cfg.config_version` deve ser a versão lida (409 se mudou). */
  putConfig(id: string, cfg: DeviceConfig) {
    return this.request<DeviceConfig>(`/v1/devices/${id}/config`, { method: 'PUT', body: cfg });
  }

  sendCommand(id: string, cmd: Command) {
    return this.request<{ id: string; cmd: Command }>(`/v1/devices/${id}/commands`, { method: 'POST', body: { cmd } });
  }

  telemetry(id: string, from: Date, to: Date, resolution: Resolution) {
    return this.request<TelemetryResponse>(`/v1/devices/${id}/telemetry`, {
      query: { from: from.toISOString(), to: to.toISOString(), resolution },
    });
  }

  alerts(id: string, limit = 50) {
    return this.request<Alert[]>(`/v1/devices/${id}/alerts`, { query: { limit } });
  }
}
