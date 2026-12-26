/**
 * Validação com os JSON Schemas de /contracts (fonte única da verdade).
 * Os tipos TypeScript são gerados dos mesmos schemas (npm run gen:types).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Ajv2020 } from 'ajv/dist/2020.js';
import formatsModule from 'ajv-formats';

import type { DeviceConfig } from '../generated/device_config.js';
import type { Telemetry } from '../generated/telemetry.js';
import { MIN_SPAN_MM } from './level.js';

export type { DeviceConfig, Telemetry };

// Interop CommonJS/ESM: em NodeNext o default do ajv-formats é o objeto do módulo.
const addFormats = (formatsModule as unknown as { default: typeof formatsModule.default }).default;

const CONTRACTS_DIR = process.env.CONTRACTS_DIR ??
  join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'contracts');

function loadSchema(name: string): object {
  return JSON.parse(readFileSync(join(CONTRACTS_DIR, name), 'utf8')) as object;
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const telemetryValidator = ajv.compile<Telemetry>(loadSchema('telemetry.schema.json'));
const configValidator = ajv.compile<DeviceConfig>(loadSchema('device_config.schema.json'));

export interface ValidationResult<T> {
  ok: boolean;
  value?: T;
  errors?: string[];
}

function fmt(errors: typeof telemetryValidator.errors): string[] {
  return (errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`.trim());
}

export function validateTelemetry(input: unknown): ValidationResult<Telemetry> {
  if (telemetryValidator(input)) {
    return { ok: true, value: input };
  }
  return { ok: false, errors: fmt(telemetryValidator.errors) };
}

/** Teto de limite + histerese: acima disso o alerta quase nunca rearma. Igual ao firmware. */
const MAX_REARM_PCT = 95;

/** Schema + regras que o JSON Schema não expressa (altura útil, limite + histerese...). */
export function validateDeviceConfig(input: unknown): ValidationResult<DeviceConfig> {
  if (!configValidator(input)) {
    return { ok: false, errors: fmt(configValidator.errors) };
  }
  const c = input;
  const errors: string[] = [];
  if (c.calibration.d_empty_mm - c.calibration.d_full_mm < MIN_SPAN_MM) {
    errors.push(`/calibration d_empty_mm deve ser pelo menos ${MIN_SPAN_MM} mm maior que d_full_mm`);
  }
  if (c.low_level_threshold_pct + c.hysteresis_pct > MAX_REARM_PCT) {
    errors.push(`/low_level_threshold_pct somado a hysteresis_pct deve ser no máximo ${MAX_REARM_PCT}`);
  }
  if (c.measure_interval_s > c.report_interval_s) {
    errors.push('/measure_interval_s não pode ser maior que report_interval_s');
  }
  if (c.geometry && c.geometry.type !== 'cylinder' && !c.geometry.b_mm) {
    errors.push('/geometry b_mm é obrigatório para este tipo');
  }
  const ab = c.abnormal_drop;
  if (ab?.night_window_start && ab.night_window_start === ab.night_window_end) {
    errors.push('/abnormal_drop janela noturna vazia');
  }
  if (c.timezone && !isValidTimeZone(c.timezone)) {
    errors.push('/timezone fuso horário desconhecido');
  }
  return errors.length ? { ok: false, errors } : { ok: true, value: c };
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function defaultDeviceConfig(): DeviceConfig {
  return {
    config_version: 1,
    calibration: { d_empty_mm: 1000, d_full_mm: 200 },
    geometry: null,
    report_interval_s: 600,
    measure_interval_s: 60,
    report_deadband_pct: 0,
    heartbeat_interval_s: 1800,
    low_level_threshold_pct: 20,
    hysteresis_pct: 5,
    rapid_drop_threshold_pct: 0,
    rapid_drop_window_s: 1800,
    abnormal_drop: { enabled: false, threshold_pct: 6, night_window_start: '01:00', night_window_end: '05:00' },
    timezone: 'America/Sao_Paulo',
    ota_channel: 'stable',
  };
}
