/**
 * Navegação com o roteador e as telas reais: sem sessão abre o login;
 * depois do login, a lista vem da API. A rede é um fetch simulado.
 */
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

jest.mock('expo-secure-store', () => {
  const mem = new Map<string, string>();
  return {
    getItemAsync: jest.fn(async (k: string) => mem.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void mem.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void mem.delete(k)),
  };
});

const device = {
  device_id: 'esp32c3_a0b1c2d3e4f5',
  name: 'Caixa da casa',
  online: true,
  connection_state: 'online',
  last_seen_at: new Date().toISOString(),
  last_reading_at: new Date().toISOString(),
  rssi: -58,
  sensor_status: 'OK',
  level_pct: 72.4,
  volume_l: 543.2,
  config_version: 1,
  config_acked_version: 1,
  config_error: null,
};

const requests: string[] = [];

beforeEach(() => {
  requests.length = 0;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    requests.push(`${init?.method ?? 'GET'} ${path}`);
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    if (path === '/v1/auth/login') {
      const { password } = JSON.parse(String(init?.body));
      return password === 'senha-certa'
        ? json(200, { access_token: 'a', refresh_token: 'r', expires_in: 900 })
        : json(401, { error: 'INVALID_CREDENTIALS', message: 'x' });
    }
    if (path === '/v1/devices') return json(200, [device]);
    return json(404, { error: 'NOT_FOUND' });
  }) as unknown as typeof fetch;
});

/** Digita e espera o componente controlado refletir o valor. */
async function type(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
  await waitFor(() => expect(screen.getByLabelText(label).props.value).toBe(text));
}

it('login errado mostra mensagem; certo leva à lista de caixas', async () => {
  await renderRouter('./src/app', { initialUrl: '/' });

  expect(await screen.findByText('Monitor de nível')).toBeTruthy();
  await type('E-mail', 'ana@example.com');
  await type('Senha', 'senha-errada');
  await fireEvent.press(screen.getByTestId('login-submit'));
  expect(await screen.findByText('E-mail ou senha incorretos.')).toBeTruthy();

  await type('Senha', 'senha-certa');
  await fireEvent.press(screen.getByTestId('login-submit'));

  expect(await screen.findByText('Caixa da casa')).toBeTruthy();
  expect(screen.getByText('72%')).toBeTruthy();
  expect(screen.getByText('543 L')).toBeTruthy();
  await waitFor(() => expect(requests).toContain('GET /v1/devices'));
});
