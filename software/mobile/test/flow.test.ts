import {
  bindDevice,
  changeWifi,
  dedupeNetworks,
  finishOnServer,
  measureNow,
  OnboardingError,
  parseLabelQr,
  readDevInfo,
  setCalibration,
  type ProvDevice,
  type ProvState,
} from '@/lib/onboarding/flow';

/** Simula os endpoints do firmware (firmware/components/provisioning). */
class FakeDevice implements ProvDevice {
  name = 'NIVEL-1A2B';
  state: ProvState = 'IDLE';
  detail: string | null = null;
  claims: Array<Record<string, string>> = [];
  calib: unknown = null;
  wifiResult: 'ok' | 'auth' | 'notfound' = 'ok';
  claimed = false;
  wifiConnected = false;
  /** Modo de recuperação: sem calib nem claim (firmware/components/provisioning). */
  recovery = false;
  provisioned: Array<[string, string]> = [];
  resets = 0;
  /** Sequência de estados devolvida pelo status após o Wi-Fi. */
  script: Array<[ProvState, string | null]> = [['WIFI_OK', null], ['CLOUD_BOUND', null]];
  live: object = { ok: true, sensor_status: 'OK', distance_mm: 412.6, stddev_mm: 1.8, age_ms: 830 };

  async request(endpoint: string, body: Record<string, unknown>): Promise<unknown> {
    if (this.recovery && (endpoint === 'calib' || endpoint === 'claim')) throw new Error('endpoint inexistente');
    switch (endpoint) {
      case 'dev-info':
        return { device_id: 'esp32c3_a0b1c2d3e4f5', fw_version: '0.1.0', wifi_state: this.wifiConnected ? 'CONNECTED' : 'DISCONNECTED', claimed: this.claimed };
      case 'calib':
        if (body.op === 'measure') return this.live;
        if ((body.d_empty_mm as number) <= (body.d_full_mm as number)) return { ok: false, error: 'INVALID_CALIBRATION' };
        this.calib = body;
        return { ok: true };
      case 'claim':
        this.claims.push(body as Record<string, string>);
        // O pedido novo apaga o erro do anterior (prov_fsm_claim_received).
        if (this.wifiConnected) this.state = 'WIFI_OK';
        return { ok: true };
      case 'wifi-reset':
        this.resets++;
        this.wifiConnected = false;
        this.state = 'IDLE';
        return { ok: true };
      case 'status': {
        if (this.state !== 'IDLE' && this.script.length) {
          const [s, d] = this.script.shift()!;
          this.state = s;
          this.detail = d;
        }
        return { state: this.state, detail: this.detail };
      }
    }
    return undefined;
  }
  async scanWifi() {
    return [];
  }
  async provision(ssid: string, password: string) {
    if (this.wifiConnected) throw new Error('credentials already received'); // como o ESP-IDF
    this.provisioned.push([ssid, password]);
    this.state = 'CONNECTING_WIFI';
    if (this.wifiResult === 'auth') {
      this.state = 'WIFI_AUTH_FAIL';
      this.script = [];
      throw new Error('Wi-Fi failed');
    }
    if (this.wifiResult === 'notfound') {
      this.state = 'WIFI_NOT_FOUND';
      this.script = [];
      throw new Error('Wi-Fi failed');
    }
    this.wifiConnected = this.wifiResult === 'ok';
  }
  disconnect() {}
}

const api = () => {
  let n = 0;
  return { createClaimToken: jest.fn(async () => ({ claim_token: `tok-${++n}`, expires_at: '' })) };
};
const noSleep = async () => undefined;

describe('QR da etiqueta', () => {
  it('lê o formato da Espressif', () => {
    expect(parseLabelQr('{"ver":"v1","name":"NIVEL-1A2B","pop":"abcd1234","transport":"ble"}')).toEqual({
      name: 'NIVEL-1A2B',
      pop: 'abcd1234',
    });
    expect(parseLabelQr('{"pop":"abcd1234","name":"OUTRO"}')).toEqual({ name: undefined, pop: 'abcd1234' });
  });
  it.each(['lixo', '{"name":"NIVEL-1"}', '{"pop":"ab"}', '{"pop":"abcd1234","transport":"softap"}'])('rejeita %s', (t) => {
    expect(() => parseLabelQr(t)).toThrow(OnboardingError);
  });
});

describe('endpoints', () => {
  it('dev-info, calibração e leitura ao vivo', async () => {
    const d = new FakeDevice();
    await expect(readDevInfo(d)).resolves.toMatchObject({ device_id: 'esp32c3_a0b1c2d3e4f5', claimed: false });
    await setCalibration(d, { d_empty_mm: 1000.4, d_full_mm: 200 });
    expect(d.calib).toEqual({ op: 'set', d_empty_mm: 1000, d_full_mm: 200 });
    await expect(setCalibration(d, { d_empty_mm: 200, d_full_mm: 1000 })).rejects.toMatchObject({ code: 'INVALID_CALIBRATION' });
    await expect(setCalibration(d, { d_empty_mm: 5000, d_full_mm: 200 })).rejects.toMatchObject({ code: 'INVALID_CALIBRATION' });
    await expect(measureNow(d)).resolves.toEqual({ distance_mm: 412.6, stddev_mm: 1.8, age_ms: 830 });
    d.live = { ok: false, error: 'NO_MEASUREMENT_YET' };
    await expect(measureNow(d)).rejects.toMatchObject({ code: 'NO_MEASUREMENT_YET' });
    d.live = { ok: true, sensor_status: 'SENSOR_TIMEOUT', distance_mm: null, age_ms: 100 };
    await expect(measureNow(d)).rejects.toMatchObject({ code: 'SENSOR_ERROR' });
  });

  it('redes: uma por SSID, a mais forte, sem ocultas', () => {
    expect(
      dedupeNetworks([
        { ssid: 'Casa', rssi: -70, auth: 3 },
        { ssid: '', rssi: -40, auth: 3 },
        { ssid: 'Casa', rssi: -50, auth: 3 },
        { ssid: 'Vizinho', rssi: -60, auth: 3 },
      ]),
    ).toEqual([
      { ssid: 'Casa', rssi: -50, auth: 3 },
      { ssid: 'Vizinho', rssi: -60, auth: 3 },
    ]);
  });
});

describe('bindDevice', () => {
  it('claim antes do Wi-Fi e espera CLOUD_BOUND', async () => {
    const d = new FakeDevice();
    const a = api();
    const phases: string[] = [];
    await bindDevice({ dev: d, api: a, apiBase: 'https://api.example.com/', ssid: 'Casa', password: 'senha123', sleep: noSleep, onPhase: (p) => phases.push(p) });
    expect(d.claims).toEqual([{ claim_token: 'tok-1', api_base: 'https://api.example.com' }]);
    expect(phases).toEqual(['claim', 'wifi', 'cloud', 'done']);
  });

  it('api_base não-HTTPS não é enviado (o firmware recusaria)', async () => {
    const d = new FakeDevice();
    await bindDevice({ dev: d, api: api(), apiBase: 'http://10.0.2.2:3000', ssid: 'Casa', password: 'x', sleep: noSleep });
    expect(d.claims).toEqual([{ claim_token: 'tok-1' }]);
  });

  it('senha errada e rede não encontrada têm mensagens próprias', async () => {
    const d = new FakeDevice();
    d.wifiResult = 'auth';
    await expect(bindDevice({ dev: d, api: api(), ssid: 'Casa', password: 'errada', sleep: noSleep })).rejects.toMatchObject({
      code: 'WIFI_AUTH_FAIL',
      message: 'Senha do Wi-Fi incorreta.',
    });
    const d2 = new FakeDevice();
    d2.wifiResult = 'notfound';
    await expect(bindDevice({ dev: d2, api: api(), ssid: 'Casa5G', password: 'x', sleep: noSleep })).rejects.toMatchObject({
      code: 'WIFI_NOT_FOUND',
    });
  });

  it('claim recusado: pede token novo e tenta uma vez', async () => {
    const d = new FakeDevice();
    d.script = [['WIFI_OK', null], ['ERROR', 'CLAIM_REJECTED'], ['CONNECTING_WIFI', null], ['CLOUD_BOUND', null]];
    const a = api();
    await bindDevice({ dev: d, api: a, ssid: 'Casa', password: 'x', sleep: noSleep });
    expect(d.claims.map((c) => c.claim_token)).toEqual(['tok-1', 'tok-2']);

    const d2 = new FakeDevice();
    d2.script = [['ERROR', 'CLAIM_REJECTED'], ['ERROR', 'CLAIM_REJECTED']];
    await expect(bindDevice({ dev: d2, api: api(), ssid: 'Casa', password: 'x', sleep: noSleep })).rejects.toMatchObject({
      code: 'CLAIM_REJECTED',
    });
  });

  it('sem internet e tempo esgotado', async () => {
    const d = new FakeDevice();
    d.script = [['WIFI_OK', null], ['ERROR', 'NO_INTERNET']];
    await expect(bindDevice({ dev: d, api: api(), ssid: 'Casa', password: 'x', sleep: noSleep })).rejects.toMatchObject({
      code: 'NO_INTERNET',
    });

    const d2 = new FakeDevice();
    d2.script = Array.from({ length: 1000 }, () => ['WIFI_OK', null] as [ProvState, null]);
    let t = 0;
    await expect(
      bindDevice({ dev: d2, api: api(), ssid: 'Casa', password: 'x', sleep: async (ms) => void (t += ms), now: () => t, timeoutMs: 5000 }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('novas tentativas de vínculo', () => {
  const run = (dev: FakeDevice, ssid: string, extra: Partial<Parameters<typeof bindDevice>[0]> = {}) =>
    bindDevice({ dev, api: api(), ssid, password: 'senha123', sleep: noSleep, ...extra });

  it('sem internet: repetir na mesma rede não reenvia o Wi-Fi', async () => {
    const d = new FakeDevice();
    d.script = [['ERROR', 'NO_INTERNET']];
    await expect(run(d, 'Casa')).rejects.toMatchObject({ code: 'NO_INTERNET' });
    d.script = [['CLOUD_BOUND', null]];
    await run(d, 'Casa');
    expect(d.provisioned).toHaveLength(1);
    expect(d.claims).toHaveLength(2);
    expect(d.resets).toBe(0);
  });

  it('sem internet: outra rede esquece a primeira antes de enviar', async () => {
    const d = new FakeDevice();
    d.script = [['ERROR', 'NO_INTERNET']];
    await expect(run(d, 'Casa')).rejects.toMatchObject({ code: 'NO_INTERNET' });
    d.script = [['CLOUD_BOUND', null]];
    await run(d, 'Vizinho');
    expect(d.resets).toBe(1);
    expect(d.provisioned.map(([s]) => s)).toEqual(['Casa', 'Vizinho']);
  });

  it.each(['ALREADY_CLAIMED', 'DEVICE_NOT_VERIFIED'])('%s não é repetido e tem mensagem própria', async (detail) => {
    const d = new FakeDevice();
    d.script = [['ERROR', detail]];
    const isBoundOnServer = jest.fn(async () => true);
    await expect(run(d, 'Casa', { isBoundOnServer })).rejects.toMatchObject({ code: detail });
    expect(d.claims).toHaveLength(1);
    expect(isBoundOnServer).not.toHaveBeenCalled();
  });

  it('uma falha isolada do status não derruba o vínculo', async () => {
    const d = new FakeDevice();
    const real = d.request.bind(d);
    let n = 0;
    d.request = async (e, b) => {
      if (e === 'status' && n++ === 0) throw new Error('GATT 133');
      return real(e, b);
    };
    await run(d, 'Casa');
    expect(d.state).toBe('CLOUD_BOUND');
  });

  it('BLE cai no fim: pergunta ao servidor antes de dizer que falhou', async () => {
    const make = () => {
      const d = new FakeDevice();
      const real = d.request.bind(d);
      d.request = async (e, b) => {
        if (e === 'status') throw Object.assign(new Error('caiu'), { code: 'E_DEVICE_DISCONNECTED' });
        return real(e, b);
      };
      return d;
    };
    await run(make(), 'Casa', { isBoundOnServer: async () => true });
    await expect(run(make(), 'Casa', { isBoundOnServer: async () => false })).rejects.toMatchObject({ code: 'E_DEVICE_DISCONNECTED' });
  });
});

describe('finishOnServer', () => {
  const cfg = (v: number) => ({ config_version: v, calibration: { d_empty_mm: 1000, d_full_mm: 200 } }) as never;

  it('espera o aparelho aparecer, renomeia e grava a calibração (refaz em 409)', async () => {
    let gets = 0;
    let puts = 0;
    const server = {
      getDevice: jest.fn(async () => {
        if (++gets < 3) throw Object.assign(new Error('nf'), { status: 404 });
        return {} as never;
      }),
      renameDevice: jest.fn(async () => ({}) as never),
      getConfig: jest.fn(async () => cfg(puts === 0 ? 1 : 2)),
      putConfig: jest.fn(async (_id: string, c: { config_version: number }) => {
        if (++puts === 1) throw Object.assign(new Error('conflict'), { status: 409 });
        return c as never;
      }),
    };
    await finishOnServer(server, 'esp32c3_a0b1c2d3e4f5', { name: ' Casa ', calibration: { d_empty_mm: 1100.6, d_full_mm: 250 } }, { sleep: noSleep });
    expect(server.renameDevice).toHaveBeenCalledWith('esp32c3_a0b1c2d3e4f5', 'Casa');
    expect(server.putConfig).toHaveBeenLastCalledWith('esp32c3_a0b1c2d3e4f5', {
      config_version: 2,
      calibration: { d_empty_mm: 1101, d_full_mm: 250 },
    });
  });

  it('desiste com SERVER_SYNC_FAILED', async () => {
    const server = {
      getDevice: jest.fn(async () => {
        throw new Error('nf');
      }),
      renameDevice: jest.fn(),
      getConfig: jest.fn(),
      putConfig: jest.fn(),
    };
    await expect(
      finishOnServer(server as never, 'x', { name: 'a', calibration: { d_empty_mm: 1000, d_full_mm: 200 } }, { sleep: noSleep, attempts: 3 }),
    ).rejects.toMatchObject({ code: 'SERVER_SYNC_FAILED' });
    expect(server.getDevice).toHaveBeenCalledTimes(3);
  });
});

describe('troca de Wi-Fi (aparelho já vinculado)', () => {
  const recoveryDevice = () => {
    const dev = new FakeDevice();
    dev.claimed = true;
    dev.recovery = true;
    return dev;
  };

  it('no modo de recuperação: envia o Wi-Fi e espera o CLOUD_BOUND, sem claim nem calibração', async () => {
    const dev = recoveryDevice();
    await changeWifi({ dev, deviceId: 'esp32c3_a0b1c2d3e4f5', ssid: 'Casa-Nova', password: 'senha-nova-123', sleep: noSleep });
    expect(dev.provisioned).toEqual([['Casa-Nova', 'senha-nova-123']]);
    expect(dev.claims).toHaveLength(0);
    expect(dev.state).toBe('CLOUD_BOUND');
  });

  it('recusa o monitor de outra caixa antes de mexer no Wi-Fi', async () => {
    const dev = recoveryDevice();
    await expect(
      changeWifi({ dev, deviceId: 'esp32c3_ffffffffffff', ssid: 'x', password: '12345678', sleep: noSleep }),
    ).rejects.toMatchObject({ code: 'WRONG_DEVICE' });
    expect(dev.provisioned).toHaveLength(0);
  });

  it('monitor reiniciado de fábrica vai para o assistente', async () => {
    const dev = recoveryDevice();
    dev.claimed = false;
    await expect(
      changeWifi({ dev, deviceId: 'esp32c3_a0b1c2d3e4f5', ssid: 'x', password: '12345678', sleep: noSleep }),
    ).rejects.toMatchObject({ code: 'NOT_LINKED' });
  });

  it('senha errada vira mensagem clara', async () => {
    const dev = recoveryDevice();
    dev.wifiResult = 'auth';
    await expect(
      changeWifi({ dev, deviceId: 'esp32c3_a0b1c2d3e4f5', ssid: 'x', password: '12345678', sleep: noSleep }),
    ).rejects.toMatchObject({ code: 'WIFI_AUTH_FAIL', message: 'Senha do Wi-Fi incorreta.' });
  });

  it('expira se o monitor não confirmar', async () => {
    const dev = recoveryDevice();
    dev.script = [];
    let t = 0;
    await expect(
      changeWifi({
        dev,
        deviceId: 'esp32c3_a0b1c2d3e4f5',
        ssid: 'x',
        password: '12345678',
        sleep: async (ms) => void (t += ms),
        now: () => t,
        timeoutMs: 5000,
      }),
    ).rejects.toMatchObject({ code: 'TIMEOUT' });
  });
});

