/**
 * Formulário de configuração: texto dos campos <-> DeviceConfig, com as
 * mesmas regras do schema (contracts/device_config.schema.json) e as
 * regras extras do backend, e mensagens em pt-BR.
 */
import type { DeviceConfig } from './api/types';

export type GeometryType = 'none' | 'cylinder' | 'rectangular' | 'frustum';

export interface ConfigForm {
  d_empty_mm: string;
  d_full_mm: string;
  geometry: GeometryType;
  a_mm: string;
  b_mm: string;
  nominal_liters: string;
  low_level_threshold_pct: string;
  hysteresis_pct: string;
  report_interval_min: string;
  measure_interval_s: string;
  abnormal_enabled: boolean;
  abnormal_threshold_pct: string;
  night_start: string;
  night_end: string;
}

export type FormErrors = Partial<Record<keyof ConfigForm, string>>;

const str = (v: number | undefined | null) => (v === undefined || v === null ? '' : String(v));

export function toForm(c: DeviceConfig): ConfigForm {
  const g = c.geometry ?? null;
  return {
    d_empty_mm: str(c.calibration.d_empty_mm),
    d_full_mm: str(c.calibration.d_full_mm),
    geometry: g ? g.type : 'none',
    a_mm: str(g?.a_mm),
    b_mm: str(g?.b_mm),
    nominal_liters: str(g?.nominal_liters),
    low_level_threshold_pct: str(c.low_level_threshold_pct),
    hysteresis_pct: str(c.hysteresis_pct),
    report_interval_min: str(Math.round(c.report_interval_s / 60)),
    measure_interval_s: str(c.measure_interval_s),
    abnormal_enabled: c.abnormal_drop?.enabled ?? false,
    abnormal_threshold_pct: str(c.abnormal_drop?.threshold_pct ?? 6),
    night_start: c.abnormal_drop?.night_window_start ?? '01:00',
    night_end: c.abnormal_drop?.night_window_end ?? '05:00',
  };
}

const num = (s: string): number => (s.trim() === '' ? NaN : Number(s.trim().replace(',', '.')));
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Valida e monta a nova config sobre a atual (preserva campos que o
 * formulário não edita, como timezone, ota_channel e config_version).
 */
export function fromForm(base: DeviceConfig, f: ConfigForm): { config?: DeviceConfig; errors: FormErrors } {
  const e: FormErrors = {};
  const int = (k: keyof ConfigForm, min: number, max: number, label: string): number => {
    const v = num(f[k] as string);
    if (!Number.isInteger(v) || v < min || v > max) e[k] = `${label}: número inteiro entre ${min} e ${max}.`;
    return v;
  };

  const dEmpty = int('d_empty_mm', 51, 4500, 'Distância com a caixa vazia');
  const dFull = int('d_full_mm', 50, 4499, 'Distância com a caixa cheia');
  if (!e.d_empty_mm && !e.d_full_mm && dEmpty <= dFull) {
    e.d_empty_mm = 'A distância com a caixa vazia deve ser maior que com a caixa cheia.';
  }

  let geometry: DeviceConfig['geometry'] = null;
  if (f.geometry !== 'none') {
    const a = int('a_mm', 100, 10000, f.geometry === 'rectangular' ? 'Largura' : 'Diâmetro');
    let b: number | undefined;
    if (f.geometry !== 'cylinder') b = int('b_mm', 100, 10000, f.geometry === 'rectangular' ? 'Comprimento' : 'Diâmetro do topo');
    let nominal: number | undefined;
    if (f.nominal_liters.trim()) nominal = int('nominal_liters', 1, 100000, 'Capacidade');
    geometry = { type: f.geometry, a_mm: a, ...(b !== undefined ? { b_mm: b } : {}), ...(nominal !== undefined ? { nominal_liters: nominal } : {}) };
  }

  const low = int('low_level_threshold_pct', 0, 100, 'Alerta de nível baixo');
  const hyst = int('hysteresis_pct', 0, 30, 'Histerese');
  const reportMin = int('report_interval_min', 5, 15, 'Intervalo de envio (min)');
  const measure = int('measure_interval_s', 15, 300, 'Intervalo de medição (s)');
  if (!e.report_interval_min && !e.measure_interval_s && measure > reportMin * 60) {
    e.measure_interval_s = 'A medição não pode ser menos frequente que o envio.';
  }

  const thr = int('abnormal_threshold_pct', 3, 30, 'Queda mínima');
  if (!HHMM.test(f.night_start)) e.night_start = 'Use o formato HH:MM.';
  if (!HHMM.test(f.night_end)) e.night_end = 'Use o formato HH:MM.';
  if (!e.night_start && !e.night_end && f.night_start === f.night_end) e.night_end = 'O início e o fim da janela não podem ser iguais.';

  if (Object.keys(e).length) return { errors: e };
  return {
    errors: {},
    config: {
      ...base,
      calibration: { d_empty_mm: dEmpty, d_full_mm: dFull },
      geometry,
      low_level_threshold_pct: low,
      hysteresis_pct: hyst,
      report_interval_s: reportMin * 60,
      measure_interval_s: measure,
      abnormal_drop: {
        ...base.abnormal_drop,
        enabled: f.abnormal_enabled,
        threshold_pct: thr,
        night_window_start: f.night_start,
        night_window_end: f.night_end,
      },
    },
  };
}

/** Texto do alerta noturno (regra de UX: sem prometer detectar vazamento). */
export const ABNORMAL_DROP_HELP =
  'Avisa quando o nível cai de forma contínua durante a madrugada, um consumo fora do padrão para o horário. ' +
  'Enquanto a boia estiver reabastecendo a caixa, quedas pequenas ficam encobertas e não são detectadas.';
