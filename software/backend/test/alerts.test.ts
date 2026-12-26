import { describe, expect, it } from 'vitest';

import {
  ABNORMAL_SUSTAIN_MS,
  alertText,
  evaluateReading,
  evaluateSilence,
  deviceSeen,
  initialAlertState,
  nightKey,
  normalizeAlertState,
  type AlertSettings,
  type AlertState,
  type AlertEvent,
} from '../src/domain/alerts.js';

const TZ = 'America/Sao_Paulo'; // UTC-3, sem horário de verão desde 2019
const MIN = 60_000;

const settings = (over: Partial<AlertSettings['abnormal']> = {}): AlertSettings => ({
  lowThresholdPct: 20,
  hysteresisPct: 5,
  timezone: TZ,
  abnormal: { enabled: true, thresholdPct: 6, start: '01:00', end: '05:00', ...over },
});

/** Hora local de São Paulo -> epoch ms. */
const sp = (iso: string) => Date.parse(`${iso}-03:00`);

function run(readings: Array<[number, number | null, string?]>, cfg = settings(), s0 = initialAlertState()) {
  let s = s0;
  const events: AlertEvent[] = [];
  for (const [ts, level, status] of readings) {
    const out = evaluateReading(s, { ts, levelPct: level, sensorStatus: status ?? (level === null ? 'SENSOR_TIMEOUT' : 'OK') }, cfg);
    s = out.state;
    events.push(...out.events);
  }
  return { s, events, types: events.map((e) => e.type) };
}

describe('nightKey', () => {
  it('janela simples', () => {
    expect(nightKey(sp('2026-03-10T02:00:00'), TZ, '01:00', '05:00')).toBe('2026-03-10');
    expect(nightKey(sp('2026-03-10T05:00:00'), TZ, '01:00', '05:00')).toBeNull();
    expect(nightKey(sp('2026-03-10T00:59:00'), TZ, '01:00', '05:00')).toBeNull();
  });
  it('janela cruzando a meia-noite usa a data de início', () => {
    expect(nightKey(sp('2026-03-10T23:30:00'), TZ, '23:00', '05:00')).toBe('2026-03-10');
    expect(nightKey(sp('2026-03-11T03:00:00'), TZ, '23:00', '05:00')).toBe('2026-03-10');
    expect(nightKey(sp('2026-03-01T03:00:00'), TZ, '23:00', '05:00')).toBe('2026-02-28');
    expect(nightKey(sp('2026-03-11T12:00:00'), TZ, '23:00', '05:00')).toBeNull();
  });
  it('respeita o fuso', () => {
    // 04:30 UTC = 01:30 em SP (dentro) e 04:30 em Londres (dentro); 06:30 UTC = 03:30 SP
    expect(nightKey(Date.parse('2026-03-10T06:30:00Z'), TZ, '01:00', '05:00')).toBe('2026-03-10');
    expect(nightKey(Date.parse('2026-03-10T06:30:00Z'), 'Europe/London', '01:00', '05:00')).toBeNull();
  });
});

describe('LOW_LEVEL', () => {
  it('dispara uma vez e rearma só após histerese', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types } = run([
      [t, 30],
      [t + 10 * MIN, 20], // dispara (<= limite)
      [t + 20 * MIN, 18],
      [t + 30 * MIN, 22], // dentro da histerese: continua ativo
      [t + 40 * MIN, 19],
      [t + 50 * MIN, 25], // rearma (>= 25)
      [t + 200 * MIN, 15], // dispara de novo (cooldown passou)
    ]);
    expect(types).toEqual(['LOW_LEVEL', 'LOW_LEVEL']);
  });
  it('cooldown suprime oscilação rápida após reabastecimento curto', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types } = run([
      [t, 15],
      [t + 10 * MIN, 30],
      [t + 20 * MIN, 15], // < 1 h desde o último alerta
    ]);
    expect(types).toEqual(['LOW_LEVEL']);
  });
  it('alerta suprimido pelo cooldown sai quando o intervalo acaba', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types, events } = run([
      [t, 15],
      [t + 10 * MIN, 90], // encheu
      [t + 40 * MIN, 15], // baixo de novo, dentro da 1 h
      [t + 60 * MIN, 12], // intervalo acabou e continua baixo: avisa
      [t + 180 * MIN, 10], // já avisado neste episódio
    ]);
    expect(types).toEqual(['LOW_LEVEL', 'LOW_LEVEL']);
    expect(events[1]!.levelPct).toBe(12);
  });
  it('pendente é descartado se a caixa encher antes do fim do intervalo', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types } = run([
      [t, 15],
      [t + 10 * MIN, 90],
      [t + 40 * MIN, 15],
      [t + 50 * MIN, 90],
      [t + 120 * MIN, 88],
    ]);
    expect(types).toEqual(['LOW_LEVEL']);
  });
  it('leituras velhas: falha de sensor e nível baixo esperam uma atual; queda noturna sai com a hora dela', () => {
    const now = sp('2026-03-10T09:00:00');
    let s = initialAlertState();
    const feed = (ts: number, level: number | null) => {
      const out = evaluateReading(s, { ts, levelPct: level, sensorStatus: level === null ? 'SENSOR_TIMEOUT' : 'OK' }, settings(), now);
      s = out.state;
      return out.events;
    };
    const at = sp('2026-03-10T02:40:00');
    expect(feed(sp('2026-03-10T01:00:00'), 90)).toEqual([]);
    expect(feed(sp('2026-03-10T02:00:00'), 80)).toEqual([]);
    expect(feed(at, 78)).toMatchObject([{ type: 'ABNORMAL_DROP', at }]);
    expect(feed(sp('2026-03-10T03:00:00'), 10)).toEqual([]);
    for (let i = 0; i < 4; i++) expect(feed(sp('2026-03-10T04:00:00') + i * MIN, null)).toEqual([]);
    expect(feed(now, null).map((e) => e.type)).toEqual(['SENSOR_FAILURE']);
    expect(feed(now, 10).map((e) => e.type)).toEqual(['LOW_LEVEL']);
  });
  it('falha de sensor nunca vira nível baixo', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types } = run([
      [t, 50],
      [t + MIN, null],
    ]);
    expect(types).not.toContain('LOW_LEVEL');
  });
});

describe('SENSOR_FAILURE', () => {
  it('após 3 leituras inválidas seguidas, uma vez por episódio', () => {
    const t = sp('2026-03-10T10:00:00');
    const { types } = run([
      [t, null],
      [t + MIN, null],
      [t + 2 * MIN, 50], // zera a contagem
      [t + 3 * MIN, null],
      [t + 4 * MIN, null],
      [t + 5 * MIN, null], // 3ª seguida: alerta
      [t + 6 * MIN, null],
      [t + 7 * MIN, 50],
      [t + 8 * MIN, null, 'OUT_OF_RANGE'],
      [t + 9 * MIN, null, 'OUT_OF_RANGE'],
      [t + 10 * MIN, null, 'OUT_OF_RANGE'], // novo episódio
    ]);
    expect(types).toEqual(['SENSOR_FAILURE', 'SENSOR_FAILURE']);
  });
});

describe('ABNORMAL_DROP', () => {
  const night = (hhmm: string, day = '2026-03-10') => sp(`${day}T${hhmm}:00`);

  it('queda sustentada >= limiar por 30 min dispara uma vez', () => {
    const { events } = run([
      [night('01:00'), 90],
      [night('01:30'), 88],
      [night('02:00'), 84], // queda 6 -> começa a contar
      [night('02:20'), 83],
      [night('02:30'), 82], // 30 min sustentado -> alerta
      [night('03:30'), 70],
    ]);
    expect(events.map((e) => e.type)).toEqual(['ABNORMAL_DROP']);
    expect(events[0]!.data).toMatchObject({ peak: 90, drop: 8 });
    expect(events[0]!.levelPct).toBe(82);
  });

  it('queda curta (descarga) que se recupera não dispara', () => {
    const { types } = run([
      [night('01:00'), 90],
      [night('01:10'), 83], // descarga
      [night('01:20'), 88], // boia repôs
      [night('01:40'), 83],
      [night('01:50'), 89],
    ]);
    expect(types).toEqual([]);
  });

  it('consumo diurno não conta', () => {
    const { types } = run([
      [night('09:00'), 90],
      [night('10:00'), 60],
      [night('11:00'), 50],
    ]);
    expect(types).toEqual([]);
  });

  it('leituras inválidas são ignoradas (não zeram nem disparam)', () => {
    const { types } = run([
      [night('01:00'), 90],
      [night('01:30'), null],
      [night('01:40'), 90],
    ]);
    expect(types).toEqual([]);
  });

  it('reinicia a cada noite; desativado não dispara', () => {
    const seq: Array<[number, number]> = [
      [night('01:00'), 90],
      [night('01:40'), 80],
      [night('02:20'), 79],
      [night('01:00', '2026-03-11'), 95],
      [night('01:40', '2026-03-11'), 85],
      [night('02:20', '2026-03-11'), 84],
    ];
    expect(run(seq).types).toEqual(['ABNORMAL_DROP', 'ABNORMAL_DROP']);
    expect(run(seq, settings({ enabled: false })).types).toEqual([]);
  });

  it('janela cruzando a meia-noite acompanha a mesma noite', () => {
    const cfg = settings({ start: '23:00', end: '05:00' });
    const { types } = run(
      [
        [sp('2026-03-10T23:30:00'), 90],
        [sp('2026-03-11T00:30:00'), 83],
        [sp('2026-03-11T01:01:00'), 82],
      ],
      cfg,
    );
    expect(types).toEqual(['ABNORMAL_DROP']);
    expect(ABNORMAL_SUSTAIN_MS).toBe(30 * MIN);
  });
});

describe('offline', () => {
  it('silêncio > limite dispara uma vez; mensagem seguinte gera "reconectado"', () => {
    const now = sp('2026-03-10T12:00:00');
    let s: AlertState = initialAlertState();
    expect(evaluateSilence(s, now - 59 * MIN, now, 60).events).toEqual([]);
    const off = evaluateSilence(s, now - 61 * MIN, now, 60);
    expect(off.events.map((e) => e.type)).toEqual(['DEVICE_OFFLINE']);
    s = off.state;
    expect(evaluateSilence(s, now - 120 * MIN, now + MIN, 60).events).toEqual([]);
    const back = evaluateReading(s, { ts: now, levelPct: 50, sensorStatus: 'OK' }, settings());
    expect(back.events.map((e) => e.type)).toEqual(['DEVICE_BACK_ONLINE']);
    expect(deviceSeen(back.state).events).toEqual([]);
  });
});

describe('estado e textos', () => {
  it('normaliza estado parcial/legado', () => {
    expect(normalizeAlertState({ low: { active: true } }).low).toEqual({ active: true, pending: false, lastAlertAt: null });
    expect(normalizeAlertState(null)).toEqual(initialAlertState());
  });
  it('textos seguem a regra de UX (sem prometer vazamento)', () => {
    const t = alertText({ type: 'ABNORMAL_DROP', levelPct: 82, data: { peak: 90, drop: 8 } }, 'Casa');
    expect(t.title).toBe('Alerta de queda anormal de nível');
    expect(t.message).toContain('8%');
    expect(t.message.toLowerCase()).not.toContain('vazamento');
    expect(alertText({ type: 'LOW_LEVEL', levelPct: 19.6, data: { threshold: 20 } }, 'Casa').message).toBe(
      'Casa: nível em 20% (limite 20%).',
    );
  });
});
