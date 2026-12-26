import { ApiClient, ApiError, MemoryTokenStore, NetworkError } from '@/lib/api/client';

type Handler = (url: string, init: RequestInit) => { status: number; body?: unknown } | Promise<{ status: number; body?: unknown }>;

function fakeFetch(handler: Handler) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = await handler(url, init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status });
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const tokens = (n: number) => ({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in: 900 });
const auth = (init: RequestInit) => (init.headers as Record<string, string>).authorization;

describe('ApiClient', () => {
  it('login guarda os tokens e envia Bearer nas chamadas seguintes', async () => {
    const store = new MemoryTokenStore();
    const f = fakeFetch((url, init) => {
      if (url.endsWith('/v1/auth/login')) return { status: 200, body: tokens(1) };
      expect(auth(init)).toBe('Bearer a1');
      return { status: 200, body: [] };
    });
    const api = new ApiClient('https://api.test/', store, { fetch: f.fn });
    await api.login('a@b.c', 'senha-forte');
    expect(await store.get()).toEqual(tokens(1));
    await expect(api.listDevices()).resolves.toEqual([]);
    expect(f.calls[1]!.url).toBe('https://api.test/v1/devices');
  });

  it('renova uma vez em 401 e repete; requisições simultâneas dividem a renovação', async () => {
    const store = new MemoryTokenStore(tokens(1));
    let refreshes = 0;
    const f = fakeFetch(async (url, init) => {
      if (url.endsWith('/v1/auth/refresh')) {
        refreshes++;
        await new Promise((r) => setTimeout(r, 10));
        expect(JSON.parse(init.body as string)).toEqual({ refresh_token: 'r1' });
        return { status: 200, body: tokens(2) };
      }
      return auth(init) === 'Bearer a2' ? { status: 200, body: { ok: url } } : { status: 401, body: { error: 'UNAUTHORIZED' } };
    });
    const api = new ApiClient('https://api.test', store, { fetch: f.fn });
    const [a, b] = await Promise.all([api.getDevice('x'), api.alerts('x')]);
    expect(a).toEqual({ ok: 'https://api.test/v1/devices/x' });
    expect(b).toEqual({ ok: 'https://api.test/v1/devices/x/alerts?limit=50' });
    expect(refreshes).toBe(1);
    expect((await store.get())?.access_token).toBe('a2');
  });

  it('refresh recusado limpa a sessão e avisa', async () => {
    const store = new MemoryTokenStore(tokens(1));
    const lost = jest.fn();
    const f = fakeFetch((url) => (url.endsWith('/refresh') ? { status: 401, body: { error: 'INVALID_REFRESH_TOKEN' } } : { status: 401 }));
    const api = new ApiClient('https://api.test', store, { fetch: f.fn, onSessionLost: lost });
    await expect(api.listDevices()).rejects.toMatchObject({ status: 401 });
    expect(lost).toHaveBeenCalled();
    expect(await store.get()).toBeNull();
  });

  it.each([
    ['sem rede', () => Promise.reject(new TypeError('Network request failed'))],
    ['servidor fora do ar', () => Promise.resolve({ status: 503 })],
    ['limite de requisições', () => Promise.resolve({ status: 429 })],
  ])('renovação que falha por %s mantém a sessão', async (_nome, refresh) => {
    const store = new MemoryTokenStore(tokens(1));
    const lost = jest.fn();
    let up = false;
    const f = fakeFetch((url, init) => {
      if (url.endsWith('/refresh')) return up ? { status: 200, body: tokens(2) } : refresh();
      return auth(init) === 'Bearer a2' ? { status: 200, body: [] } : { status: 401 };
    });
    const api = new ApiClient('https://api.test', store, { fetch: f.fn, onSessionLost: lost });
    await expect(api.listDevices()).rejects.toBeInstanceOf(Error);
    expect(lost).not.toHaveBeenCalled();
    expect(await store.get()).toEqual(tokens(1));
    up = true;
    await expect(api.listDevices()).resolves.toEqual([]);
  });

  it('erros da API viram ApiError com código e detalhes', async () => {
    const f = fakeFetch(() => ({
      status: 422,
      body: { error: 'INVALID_CONFIG', message: 'configuração inválida', details: ['/calibration x'] },
    }));
    const api = new ApiClient('https://api.test', new MemoryTokenStore(tokens(1)), { fetch: f.fn });
    const err = await api.putConfig('x', {} as never).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'INVALID_CONFIG', details: ['/calibration x'] });
  });

  it('falha de rede vira NetworkError; 204 retorna undefined', async () => {
    const down = new ApiClient('https://api.test', new MemoryTokenStore(tokens(1)), {
      fetch: (async () => {
        throw new TypeError('Network request failed');
      }) as unknown as typeof fetch,
    });
    await expect(down.listDevices()).rejects.toBeInstanceOf(NetworkError);
    const f = fakeFetch(() => ({ status: 204 }));
    const ok = new ApiClient('https://api.test', new MemoryTokenStore(tokens(1)), { fetch: f.fn });
    await expect(ok.deleteDevice('x')).resolves.toBeUndefined();
    expect(f.calls[0]!.init.method).toBe('DELETE');
  });

  it('logout apaga a sessão local mesmo sem rede', async () => {
    const store = new MemoryTokenStore(tokens(1));
    const api = new ApiClient('https://api.test', store, {
      fetch: (async () => {
        throw new TypeError('offline');
      }) as unknown as typeof fetch,
    });
    await api.logout();
    expect(await store.get()).toBeNull();
  });
});
