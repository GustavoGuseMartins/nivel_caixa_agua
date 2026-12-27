import type { DeviceConfig, DeviceSummary, TelemetryPoint } from '@/lib/api/types';
import { chartGeometry, RANGES } from '@/lib/chart';
import { ABNORMAL_DROP_HELP, fromForm, mergeForm, toForm } from '@/lib/configForm';
import { configPending, deviceHealth, formatPct, mmToCmText, parseCmToMm, readingIsStale, timeAgo } from '@/lib/format';

const base: DeviceConfig = {
  config_version: 3,
  calibration: { d_empty_mm: 1000, d_full_mm: 200 },
  geometry: null,
  report_interval_s: 600,
  measure_interval_s: 60,
  low_level_threshold_pct: 20,
  hysteresis_pct: 5,
  abnormal_drop: { enabled: false, threshold_pct: 6, night_window_start: '01:00', night_window_end: '05:00' },
  timezone: 'America/Sao_Paulo',
  ota_channel: 'stable',
};

describe('formulário de configuração', () => {
  it('ida e volta preserva a config', () => {
    expect(fromForm(base, toForm(base))).toEqual({ errors: {}, config: base });
  });

  it('monta geometria e preserva campos não editados', () => {
    const f = { ...toForm(base), geometry: 'frustum' as const, a_cm: '95', b_cm: '123', nominal_liters: '1000', abnormal_enabled: true };
    const r = fromForm(base, f);
    expect(r.config).toMatchObject({
      config_version: 3,
      timezone: 'America/Sao_Paulo',
      geometry: { type: 'frustum', a_mm: 950, b_mm: 1230, nominal_liters: 1000 },
      abnormal_drop: { enabled: true },
    });
  });

  it('valida as regras do backend com mensagens em pt-BR', () => {
    const r = fromForm(base, {
      ...toForm(base),
      d_empty_cm: '20',
      d_full_cm: '100',
      report_interval_min: '5',
      measure_interval_s: '301',
      night_start: '25:00',
      geometry: 'rectangular',
      a_cm: '100',
      b_cm: '',
    });
    expect(r.config).toBeUndefined();
    expect(r.errors.d_empty_cm).toContain('maior');
    expect(r.errors.measure_interval_s).toBeDefined();
    expect(r.errors.night_start).toBe('Use o formato HH:MM.');
    expect(r.errors.b_cm).toBeDefined();
    const r2 = fromForm(base, { ...toForm(base), measure_interval_s: '300', report_interval_min: '4' });
    expect(r2.errors.report_interval_min).toBeDefined();
  });

  it('altura útil mínima de 10 cm e alerta que consegue rearmar', () => {
    const f = toForm(base);
    expect(fromForm(base, { ...f, d_empty_cm: '30', d_full_cm: '20,1' }).errors.d_empty_cm).toContain('10 cm');
    expect(fromForm(base, { ...f, d_empty_cm: '30', d_full_cm: '20' }).errors).toEqual({});
    expect(fromForm(base, { ...f, low_level_threshold_pct: '90', hysteresis_pct: '6' }).errors.hysteresis_pct).toContain('95');
    expect(fromForm(base, { ...f, low_level_threshold_pct: '90', hysteresis_pct: '5' }).errors).toEqual({});
  });

  it('centímetros na tela, milímetros no contrato', () => {
    expect(parseCmToMm('41,3')).toBe(413);
    expect(parseCmToMm(' 100.5 ')).toBe(1005);
    expect(parseCmToMm('')).toBeNaN();
    expect(parseCmToMm('1e3')).toBeNaN();
    expect(mmToCmText(1234)).toBe('123,4');
    for (const mm of [50, 413, 1005, 4500]) expect(parseCmToMm(mmToCmText(mm))).toBe(mm);
  });

  it('conflito: mantém a mudança do outro celular e a deste', () => {
    const other = { ...base, config_version: 4, low_level_threshold_pct: 30 };
    const mine = { ...toForm(base), d_empty_cm: '120' };
    const merged = fromForm(other, mergeForm(base, mine, other)).config;
    expect(merged).toMatchObject({ config_version: 4, low_level_threshold_pct: 30, calibration: { d_empty_mm: 1200, d_full_mm: 200 } });
  });

  it('texto do alerta noturno não promete detectar vazamento', () => {
    expect(ABNORMAL_DROP_HELP.toLowerCase()).not.toMatch(/detecta vazamento|detectar vazamento/);
    expect(ABNORMAL_DROP_HELP).toContain('não são detectadas');
  });
});

describe('gráfico', () => {
  const p = (t: string, v: number | null, min?: number, max?: number): TelemetryPoint => ({
    t,
    level_pct: v,
    level_min_pct: min ?? v,
    level_max_pct: max ?? v,
    volume_l: null,
    sensor_status: v === null ? 'SENSOR_TIMEOUT' : 'OK',
  });
  const from = Date.parse('2026-03-10T00:00:00Z');
  const to = Date.parse('2026-03-10T04:00:00Z');

  it('falha do sensor quebra a linha (nunca liga nem cai a 0 %)', () => {
    const g = chartGeometry(
      [p('2026-03-10T00:00:00Z', 100), p('2026-03-10T01:00:00Z', 50), p('2026-03-10T02:00:00Z', null), p('2026-03-10T03:00:00Z', 0), p('2026-03-10T04:00:00Z', 0)],
      from,
      to,
      { width: 400, height: 108, padTop: 4, padBottom: 4 },
    );
    expect(g.line).toBe('M0 4 L100 54 M300 104 L400 104');
    expect(g.dots).toEqual([]);
  });

  it('período sem dados quebra a linha', () => {
    const pts = [p('2026-03-10T00:00:00Z', 50), p('2026-03-10T00:15:00Z', 50), p('2026-03-10T03:00:00Z', 50), p('2026-03-10T03:30:00Z', 50)];
    const g = chartGeometry(pts, from, to, { width: 400, height: 108, maxGapMs: RANGES['24h'].gapMs });
    expect(g.line).toBe('M0 54 L25 54 M300 54 L350 54');
  });

  it('ponto isolado vira círculo; faixa usa mínimo e máximo', () => {
    const g = chartGeometry([p('2026-03-10T02:00:00Z', 50, 40, 60)], from, to, { width: 400, height: 108 });
    expect(g.dots).toEqual([{ x: 200, y: 54 }]);
    const g2 = chartGeometry([p('2026-03-10T00:00:00Z', 50, 40, 60), p('2026-03-10T04:00:00Z', 50, 40, 60)], from, to, { width: 400, height: 108 });
    expect(g2.band).toBe('M0 44 L400 44 L400 64 L0 64 Z');
  });
});

describe('formatação', () => {
  const dev = (over: Partial<DeviceSummary> = {}): DeviceSummary => ({
    device_id: 'esp32c3_a0b1c2d3e4f5',
    name: 'Casa',
    online: true,
    connection_state: 'online',
    last_seen_at: '2026-03-10T11:58:00Z',
    last_reading_at: '2026-03-10T11:55:00Z',
    rssi: -60,
    sensor_status: 'OK',
    level_pct: 50,
    volume_l: null,
    config_version: 2,
    config_acked_version: 2,
    config_error: null,
    ...over,
  });

  it('nível nulo aparece como traço, nunca 0 %', () => {
    expect(formatPct(null)).toBe('—');
    expect(formatPct(49.6)).toBe('50%');
  });

  it('tempo relativo', () => {
    const now = Date.parse('2026-03-10T12:00:00Z');
    expect(timeAgo('2026-03-10T11:59:30Z', now)).toBe('agora');
    expect(timeAgo('2026-03-10T11:55:00Z', now)).toBe('há 5 min');
    expect(timeAgo('2026-03-10T09:00:00Z', now)).toBe('há 3 h');
    expect(timeAgo('2026-03-08T12:00:00Z', now)).toBe('há 2 dias');
    expect(timeAgo(null, now)).toBe('nunca');
  });

  it('saúde do monitor por prioridade', () => {
    expect(deviceHealth(dev({ online: false, connection_state: 'shutdown' })).label).toBe('Desligado pelo botão');
    expect(deviceHealth(dev({ online: false, last_seen_at: null })).label).toBe('Aguardando primeira conexão');
    expect(deviceHealth(dev({ sensor_status: 'SENSOR_TIMEOUT', level_pct: null }))).toEqual({ label: 'Sensor não responde', tone: 'bad' });
    expect(deviceHealth(dev({ config_error: 'INVALID_CALIBRATION' })).tone).toBe('warn');
    expect(deviceHealth(dev({ level_pct: 15 }), 20)).toEqual({ label: 'Nível baixo', tone: 'warn' });
    expect(deviceHealth(dev()).tone).toBe('ok');
  });

  it('leitura antiga ou de monitor sem conexão não vale como nível atual', () => {
    const now = Date.parse('2026-03-10T12:00:00Z');
    expect(readingIsStale(dev(), now)).toBe(false);
    expect(readingIsStale(dev({ online: false }), now)).toBe(true);
    expect(readingIsStale(dev({ last_reading_at: '2026-03-10T10:30:00Z' }), now)).toBe(true);
    expect(readingIsStale(dev({ online: false, level_pct: null }), now)).toBe(false);
  });

  it('config pendente até o ack', () => {
    expect(configPending(dev({ config_version: 3, config_acked_version: 2 }))).toBe(true);
    expect(configPending(dev())).toBe(false);
    expect(configPending(dev({ config_version: 3, config_acked_version: 2, config_error: 'X' }))).toBe(false);
  });
});
