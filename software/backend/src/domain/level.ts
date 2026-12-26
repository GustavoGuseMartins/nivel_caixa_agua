/**
 * Nível e volume a partir da distância medida. Porta de
 * firmware/components/signal_processing/src/sp_level.c — os testes
 * (test/level.test.ts) usam os mesmos casos para garantir paridade.
 */
import type { DeviceConfig } from './contracts.js';

export type Calibration = DeviceConfig['calibration'];
export type Geometry = NonNullable<DeviceConfig['geometry']>;

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Altura útil mínima (d_empty - d_full), igual a SP_CAL_MIN_SPAN_MM. */
export const MIN_SPAN_MM = 100;
const EMPTY_MARGIN_MIN_MM = 50;
const EMPTY_MARGIN_PCT = 5;

/**
 * Distância além do fundo + margem: eco falso ou calibração errada, nunca
 * "caixa vazia". Mesma regra de sp_max_distance_mm() no firmware.
 */
export function isBeyondEmpty(cal: Calibration, distanceMm: number): boolean {
  const margin = Math.max(EMPTY_MARGIN_MIN_MM, (cal.d_empty_mm * EMPTY_MARGIN_PCT) / 100);
  return distanceMm > cal.d_empty_mm + margin;
}

export function levelPct(cal: Calibration, distanceMm: number): number {
  const span = cal.d_empty_mm - cal.d_full_mm;
  if (!(span > 0)) {
    throw new RangeError('calibração inválida: d_empty_mm deve ser maior que d_full_mm');
  }
  return clamp(((cal.d_empty_mm - distanceMm) / span) * 100, 0, 100);
}

/** Volume em litros, ou null sem geometria (ou geometria incompleta). */
export function volumeLiters(
  cal: Calibration,
  geom: Geometry | null | undefined,
  distanceMm: number,
): number | null {
  if (!geom || !(geom.a_mm > 0)) {
    return null;
  }
  const H = cal.d_empty_mm - cal.d_full_mm;
  if (!(H > 0)) {
    return null;
  }
  const h = clamp(cal.d_empty_mm - distanceMm, 0, H);
  const a = geom.a_mm;
  const b = geom.b_mm ?? 0;
  let mm3: number;
  switch (geom.type) {
    case 'cylinder':
      mm3 = Math.PI * (a / 2) ** 2 * h;
      break;
    case 'rectangular':
      if (!(b > 0)) return null;
      mm3 = a * b * h;
      break;
    case 'frustum': {
      if (!(b > 0)) return null;
      // Raio varia linearmente do fundo (a) até o nível 100 % (b).
      const rb = a / 2;
      const rt = b / 2;
      const rh = rb + (rt - rb) * (h / H);
      mm3 = ((Math.PI * h) / 3) * (rb * rb + rb * rh + rh * rh);
      break;
    }
    default:
      return null;
  }
  return mm3 / 1e6;
}

/** Arredonda para exibição/armazenamento (0,1). */
export const round1 = (v: number): number => Math.round(v * 10) / 10;
