/**
 * Assistente de pareamento na tela real, com o aparelho e a rede simulados:
 * a internet cai logo após o vínculo e as medidas não podem se perder em silêncio.
 */
import { fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

const ID = 'esp32c3_a0b1c2d3e4f5';

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (k: string) => mockStore.get(k) ?? null),
  setItemAsync: jest.fn(async (k: string, v: string) => void mockStore.set(k, v)),
  deleteItemAsync: jest.fn(async (k: string) => void mockStore.delete(k)),
}));

jest.mock('@/lib/onboarding/espPort', () => ({
  ensureBlePermissions: async () => undefined,
  searchDevices: async () => ['NIVEL-E4F5'],
  nothingFoundMessage: () => 'nada',
  connectDevice: async () => {
    let state = 'IDLE';
    return {
      name: 'NIVEL-E4F5',
      request: async (endpoint: string, body: { op?: string }) => {
        if (endpoint === 'dev-info') return { device_id: 'esp32c3_a0b1c2d3e4f5', fw_version: '0.1.0', wifi_state: 'DISCONNECTED', claimed: false };
        if (endpoint === 'status') return { state, detail: null };
        if (endpoint === 'calib' && body.op === 'measure') return { ok: true, sensor_status: 'OK', distance_mm: 1204.4, age_ms: 10 };
        return { ok: true };
      },
      scanWifi: async () => [{ ssid: 'Casa', rssi: -50, auth: 3 }],
      provision: async () => void (state = 'CLOUD_BOUND'),
      disconnect: () => undefined,
      onDisconnected: () => () => undefined,
    };
  },
}));

let putFails = true;
let saved: { calibration?: unknown } | null = null;
let claimed = false;

beforeEach(() => {
  mockStore.clear();
  mockStore.set('nivel.session', JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_in: 900 }));
  putFails = true;
  saved = null;
  claimed = false;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    const config = { config_version: 1, calibration: { d_empty_mm: 1000, d_full_mm: 200 }, low_level_threshold_pct: 20 };
    const device = { device_id: ID, name: 'Caixa', online: true, connection_state: 'online', level_pct: 50, volume_l: null, last_reading_at: new Date().toISOString(), last_seen_at: new Date().toISOString(), config_version: 1, config_acked_version: 1, config_error: null, rssi: -50, sensor_status: 'OK' };
    if (path === '/v1/devices/claim-tokens') {
      claimed = true;
      return json(201, { claim_token: 't', expires_at: '' });
    }
    if (path === '/v1/devices') return json(200, claimed ? [device] : []);
    if (path === `/v1/devices/${ID}/config`) {
      if (init?.method !== 'PUT') return json(200, config);
      if (putFails) throw new TypeError('Network request failed');
      saved = JSON.parse(String(init.body));
      return json(200, saved);
    }
    if (path === `/v1/devices/${ID}`) return claimed ? json(200, device) : json(404, { error: 'DEVICE_NOT_FOUND' });
    return json(200, []);
  }) as unknown as typeof fetch;
});

async function type(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
  await waitFor(() => expect(screen.getByLabelText(label).props.value).toBe(text));
}

async function pairUntilUnsaved() {
  await renderRouter('./src/app', { initialUrl: '/add' });
  await type((await screen.findByLabelText(/código da etiqueta/)).props.accessibilityLabel, 'k3j9x2qz');
  await fireEvent.press(screen.getByText(/^(Procurar|Conectar|Continuar)/));
  await fireEvent.press(await screen.findByText('NIVEL-E4F5'));
  await fireEvent.press(await screen.findByText(/como “vazia”/));
  await waitFor(() => expect(screen.getByLabelText(/Caixa vazia/).props.value).toBe('120,4'));
  await type('Caixa cheia — até o nível máximo (cm)', '25');
  await fireEvent.press(screen.getByText('Continuar'));
  await fireEvent.press(await screen.findByText(/^Casa/));
  await type('Senha do Wi-Fi', 'senha12345');
  await fireEvent.press(screen.getByText('Continuar'));
  await fireEvent.press(await screen.findByText('Concluir'));
  expect(await screen.findByText('Falta salvar as medidas')).toBeTruthy();
}

it('tentar de novo salva as medidas', async () => {
  await pairUntilUnsaved();
  putFails = false;
  await fireEvent.press(screen.getByText('Tentar de novo'));
  expect(await screen.findByText('Tudo pronto!')).toBeTruthy();
  expect(saved?.calibration).toEqual({ d_empty_mm: 1204, d_full_mm: 250 });
  expect(mockStore.has(`nivel.setup.${ID}`)).toBe(false);
});

it('salvar depois: a lista avisa e a tela do monitor permite salvar', async () => {
  await pairUntilUnsaved();
  await fireEvent.press(screen.getByText('Salvar depois'));
  await fireEvent.press(await screen.findByText('Medidas da caixa não confirmadas'));
  putFails = false;
  await fireEvent.press(await screen.findByText('Salvar as medidas agora'));
  await waitFor(() => expect(saved?.calibration).toEqual({ d_empty_mm: 1204, d_full_mm: 250 }));
  await waitFor(() => expect(screen.queryByText('Salvar as medidas agora')).toBeNull());
});
