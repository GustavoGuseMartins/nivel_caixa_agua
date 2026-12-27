import { describe, expect, it } from 'vitest';

import { validateDeviceConfig, defaultDeviceConfig } from '../src/domain/contracts.js';
import { isBeyondEmpty, levelPct, volumeLiters } from '../src/domain/level.js';
import { compareSemver } from '../src/domain/semver.js';

// Mesmos casos de firmware/test/host/test_level.c (paridade firmware x backend).
const CAL = { d_empty_mm: 1000, d_full_mm: 200 };

describe('levelPct', () => {
  it('converte distância em %, com clamp', () => {
    expect(levelPct(CAL, 200)).toBeCloseTo(100);
    expect(levelPct(CAL, 1000)).toBeCloseTo(0);
    expect(levelPct(CAL, 600)).toBeCloseTo(50);
    expect(levelPct(CAL, 150)).toBe(100);
    expect(levelPct(CAL, 1200)).toBe(0);
  });
  it('rejeita calibração invertida', () => {
    expect(() => levelPct({ d_empty_mm: 200, d_full_mm: 200 }, 100)).toThrow();
  });
});

describe('isBeyondEmpty', () => {
  it('aceita o fundo mais a margem e recusa além dela', () => {
    expect(isBeyondEmpty(CAL, 1000)).toBe(false);
    expect(isBeyondEmpty(CAL, 1050)).toBe(false);
    expect(isBeyondEmpty(CAL, 1051)).toBe(true);
    // Caixa funda: 5 % passa do piso de 50 mm.
    const deep = { d_empty_mm: 3000, d_full_mm: 300 };
    expect(isBeyondEmpty(deep, 3150)).toBe(false);
    expect(isBeyondEmpty(deep, 3151)).toBe(true);
  });
});

describe('validateDeviceConfig', () => {
  const cfg = defaultDeviceConfig();
  it('exige altura útil mínima de 100 mm', () => {
    expect(validateDeviceConfig({ ...cfg, calibration: { d_empty_mm: 300, d_full_mm: 200 } }).ok).toBe(true);
    expect(validateDeviceConfig({ ...cfg, calibration: { d_empty_mm: 299, d_full_mm: 200 } }).ok).toBe(false);
  });
  it('limita limite + histerese a 95 %', () => {
    expect(validateDeviceConfig({ ...cfg, low_level_threshold_pct: 80, hysteresis_pct: 15 }).ok).toBe(true);
    expect(validateDeviceConfig({ ...cfg, low_level_threshold_pct: 80, hysteresis_pct: 16 }).ok).toBe(false);
  });
});

describe('volumeLiters', () => {
  it('cilindro', () => {
    // pi * 0,5² * 0,8 m = 628,3 L
    expect(volumeLiters(CAL, { type: 'cylinder', a_mm: 1000 }, 200)).toBeCloseTo(628.3, 0);
  });
  it('retangular', () => {
    expect(volumeLiters(CAL, { type: 'rectangular', a_mm: 1000, b_mm: 1500 }, 600)).toBeCloseTo(600, 0);
  });
  it('tronco de cone (caixa típica)', () => {
    const g = { type: 'frustum' as const, a_mm: 950, b_mm: 1230 };
    const full = volumeLiters(CAL, g, 200)!;
    const half = volumeLiters(CAL, g, 600)!;
    expect(full).toBeCloseTo(750.6, 0);
    expect(half).toBeCloseTo(327.4, 0);
    expect(half).toBeLessThan(full / 2);
  });
  it('sem geometria ou incompleta -> null', () => {
    expect(volumeLiters(CAL, null, 500)).toBeNull();
    expect(volumeLiters(CAL, { type: 'frustum', a_mm: 900 }, 500)).toBeNull();
  });
});

describe('compareSemver', () => {
  it('ordena como o firmware', () => {
    expect(compareSemver('0.2.0', '0.1.9')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0-rc.1')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0-rc.2', '1.0.0-rc.10')).toBeLessThan(0);
    expect(compareSemver('1.0.0+build', '1.0.0')).toBe(0);
    expect(compareSemver('lixo', '0.0.1')).toBeLessThan(0);
  });
});

describe('readEspAppInfo', () => {
  it('lê versão e projeto do esp_app_desc', async () => {
    const { readEspAppInfo } = await import('../src/domain/espImage.js');
    const bin = Buffer.alloc(256);
    bin[0] = 0xe9;
    bin.writeUInt32LE(0xabcd5432, 32);
    bin.write('0.2.0', 48);
    bin.write('monitor_nivel', 80);
    expect(readEspAppInfo(bin)).toEqual({ version: '0.2.0', projectName: 'monitor_nivel' });
    bin.writeUInt32LE(0, 32);
    expect(readEspAppInfo(bin)).toBeNull();
  });
});
