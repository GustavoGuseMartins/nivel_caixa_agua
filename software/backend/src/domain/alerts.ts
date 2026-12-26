/**
 * Motor de alertas: funções puras (estado in -> estado out + eventos).
 * O estado é persistido em alert_state (jsonb) pelo serviço de ingestão.
 *
 * Regras (docs/architecture.md, seção 5, "Alertas"):
 *  - LOW_LEVEL: nível <= limite; rearma só quando volta a >= limite + histerese.
 *    No máximo um por LOW_COOLDOWN_MS: dentro do intervalo o alerta fica
 *    pendente e sai na primeira leitura baixa depois dele.
 *  - SENSOR_FAILURE: N leituras não-OK seguidas; um alerta por episódio.
 *  - ABNORMAL_DROP ("alerta de queda anormal de nível"): dentro da janela
 *    noturna (fuso do usuário), pico - atual >= limiar, sustentado por
 *    >= ABNORMAL_SUSTAIN_MS; no máximo um por noite. Leituras não-OK são
 *    ignoradas. NÃO detecta microvazamento com a boia aberta (a reposição
 *    mascara a queda) — a mensagem não promete isso.
 *  - Leitura velha (buffer offline do aparelho) atualiza o estado, mas nível
 *    baixo e falha de sensor só alertam se uma leitura atual confirmar. A
 *    queda noturna alerta mesmo atrasada, com o horário da leitura.
 *  - DEVICE_OFFLINE / DEVICE_BACK_ONLINE: sem mensagens há mais de
 *    offlineAfterMin; volta quando chega qualquer mensagem.
 */

export type AlertType =
  | 'LOW_LEVEL'
  | 'ABNORMAL_DROP'
  | 'SENSOR_FAILURE'
  | 'DEVICE_OFFLINE'
  | 'DEVICE_BACK_ONLINE';

export interface AlertEvent {
  type: AlertType;
  levelPct?: number | null;
  /** Quando aconteceu (epoch ms), se diferente de agora. */
  at?: number;
  /** Dados para a mensagem (pico, queda, status do sensor, minutos...). */
  data?: Record<string, number | string>;
}

export interface AlertState {
  /** `pending`: baixo, mas ainda sem aviso (cooldown ou leitura velha). */
  low: { active: boolean; pending: boolean; lastAlertAt: number | null };
  sensor: { failures: number; alerted: boolean };
  night: {
    key: string | null;
    peak: number | null;
    belowSince: number | null;
    alerted: boolean;
  };
  offline: { alerted: boolean };
  lastTs: number | null;
}

export interface AlertSettings {
  lowThresholdPct: number;
  hysteresisPct: number;
  abnormal: {
    enabled: boolean;
    thresholdPct: number;
    start: string; // "HH:MM"
    end: string; // "HH:MM"
  };
  timezone: string;
}

export interface Reading {
  ts: number; // epoch ms
  sensorStatus: string;
  levelPct: number | null;
}

export const LOW_COOLDOWN_MS = 60 * 60 * 1000;
/** Leitura mais velha que isto não descreve a situação atual. */
export const STALE_READING_MS = 15 * 60 * 1000;
export const SENSOR_FAILURE_COUNT = 3;
export const ABNORMAL_SUSTAIN_MS = 30 * 60 * 1000;

export function initialAlertState(): AlertState {
  return {
    low: { active: false, pending: false, lastAlertAt: null },
    sensor: { failures: 0, alerted: false },
    night: { key: null, peak: null, belowSince: null, alerted: false },
    offline: { alerted: false },
    lastTs: null,
  };
}

/** Aceita estados antigos/parciais do banco. */
export function normalizeAlertState(raw: unknown): AlertState {
  const base = initialAlertState();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<AlertState>;
  return {
    low: { ...base.low, ...r.low },
    sensor: { ...base.sensor, ...r.sensor },
    night: { ...base.night, ...r.night },
    offline: { ...base.offline, ...r.offline },
    lastTs: r.lastTs ?? null,
  };
}

// ---------------------------------------------------------------------------
// Fuso horário / janela noturna

const fmtCache = new Map<string, Intl.DateTimeFormat>();

function localParts(tsMs: number, tz: string): { y: number; m: number; d: number; minutes: number } {
  let fmt = fmtCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    fmtCache.set(tz, fmt);
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(tsMs))) {
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  }
  return { y: p.year!, m: p.month!, d: p.day!, minutes: p.hour! * 60 + p.minute! };
}

const hhmm = (s: string): number => {
  const [h, m] = s.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

const ymd = (y: number, m: number, d: number): string => {
  // Normaliza (ex.: dia 0 -> último dia do mês anterior) via UTC.
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toISOString().slice(0, 10);
};

/**
 * Se `tsMs` cai na janela [start, end) no fuso `tz`, devolve a chave da
 * noite (data local em que a janela começou); senão null.
 */
export function nightKey(tsMs: number, tz: string, start: string, end: string): string | null {
  const { y, m, d, minutes } = localParts(tsMs, tz);
  const s = hhmm(start);
  const e = hhmm(end);
  if (s === e) return null;
  if (s < e) {
    return minutes >= s && minutes < e ? ymd(y, m, d) : null;
  }
  // Janela cruza a meia-noite (ex.: 23:00-05:00).
  if (minutes >= s) return ymd(y, m, d);
  if (minutes < e) return ymd(y, m, d - 1);
  return null;
}

// ---------------------------------------------------------------------------
// Avaliação

/**
 * Avalia uma leitura nova (cronologicamente posterior à anterior; o chamador
 * descarta leituras atrasadas). Qualquer leitura também conta como "voltou
 * a falar" para o alerta de offline — use deviceSeen() para mensagens que
 * não são telemetria.
 */
export function evaluateReading(
  prev: AlertState,
  r: Reading,
  cfg: AlertSettings,
  now: number = r.ts,
): { state: AlertState; events: AlertEvent[] } {
  const events: AlertEvent[] = [];
  const seen = deviceSeen(prev);
  events.push(...seen.events);
  const s: AlertState = structuredClone(seen.state);
  s.lastTs = r.ts;

  const current = now - r.ts <= STALE_READING_MS;
  const ok = r.sensorStatus === 'OK' && r.levelPct !== null;

  // Falha de sensor
  if (!ok) {
    s.sensor.failures += 1;
    if (s.sensor.failures >= SENSOR_FAILURE_COUNT && !s.sensor.alerted && current) {
      s.sensor.alerted = true;
      events.push({ type: 'SENSOR_FAILURE', levelPct: null, data: { status: r.sensorStatus } });
    }
    // Nível baixo e queda noturna: leitura inválida não altera nada.
    return { state: s, events };
  }
  s.sensor.failures = 0;
  s.sensor.alerted = false;

  const level = r.levelPct as number;

  // Nível baixo com histerese + cooldown
  if (level <= cfg.lowThresholdPct) {
    if (!s.low.active) {
      s.low.active = true;
      s.low.pending = true;
    }
    const cooled = s.low.lastAlertAt === null || r.ts - s.low.lastAlertAt >= LOW_COOLDOWN_MS;
    if (s.low.pending && cooled && current) {
      s.low.pending = false;
      s.low.lastAlertAt = r.ts;
      events.push({ type: 'LOW_LEVEL', levelPct: level, data: { threshold: cfg.lowThresholdPct } });
    }
  } else if (level >= cfg.lowThresholdPct + cfg.hysteresisPct) {
    s.low.active = false;
    s.low.pending = false;
  }

  // Queda anormal noturna
  const ab = cfg.abnormal;
  if (ab.enabled) {
    const key = nightKey(r.ts, cfg.timezone, ab.start, ab.end);
    if (key === null) {
      // Fora da janela: nada a acompanhar (o estado da noite fica até a próxima).
    } else {
      if (s.night.key !== key) {
        s.night = { key, peak: level, belowSince: null, alerted: false };
      }
      const peak = Math.max(s.night.peak ?? level, level);
      s.night.peak = peak;
      const drop = peak - level;
      if (drop >= ab.thresholdPct) {
        s.night.belowSince ??= r.ts;
        if (!s.night.alerted && r.ts - s.night.belowSince >= ABNORMAL_SUSTAIN_MS) {
          s.night.alerted = true;
          events.push({
            type: 'ABNORMAL_DROP',
            levelPct: level,
            ...(current ? {} : { at: r.ts }),
            data: { peak: round1(peak), drop: round1(drop) },
          });
        }
      } else {
        s.night.belowSince = null;
      }
    }
  }

  return { state: s, events };
}

/** Chegou qualquer mensagem do dispositivo. */
export function deviceSeen(prev: AlertState): { state: AlertState; events: AlertEvent[] } {
  if (!prev.offline.alerted) return { state: prev, events: [] };
  const s = structuredClone(prev);
  s.offline.alerted = false;
  return { state: s, events: [{ type: 'DEVICE_BACK_ONLINE' }] };
}

/** Verificação periódica de silêncio. */
export function evaluateSilence(
  prev: AlertState,
  lastSeenAt: number | null,
  now: number,
  offlineAfterMin: number,
): { state: AlertState; events: AlertEvent[] } {
  if (prev.offline.alerted || lastSeenAt === null) return { state: prev, events: [] };
  const silentMs = now - lastSeenAt;
  if (silentMs <= offlineAfterMin * 60_000) return { state: prev, events: [] };
  const s = structuredClone(prev);
  s.offline.alerted = true;
  return {
    state: s,
    events: [{ type: 'DEVICE_OFFLINE', data: { minutes: Math.floor(silentMs / 60_000) } }],
  };
}

const round1 = (v: number): number => Math.round(v * 10) / 10;

// ---------------------------------------------------------------------------
// Textos (pt-BR). Regra de UX: falar em "queda anormal de nível", nunca
// prometer detecção de vazamento.

const pct = (v: unknown): string =>
  typeof v === 'number' ? `${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}%` : '—';

export function alertText(ev: AlertEvent, deviceName: string): { title: string; message: string } {
  const d = ev.data ?? {};
  switch (ev.type) {
    case 'LOW_LEVEL':
      return {
        title: 'Nível baixo',
        message: `${deviceName}: nível em ${pct(ev.levelPct)} (limite ${pct(d.threshold)}).`,
      };
    case 'ABNORMAL_DROP':
      return {
        title: 'Alerta de queda anormal de nível',
        message:
          `${deviceName}: o nível caiu ${pct(d.drop)} durante a madrugada ` +
          `(de ${pct(d.peak)} para ${pct(ev.levelPct)}), um consumo fora do padrão para o horário. ` +
          'Verifique torneiras, descargas e a boia.',
      };
    case 'SENSOR_FAILURE':
      return {
        title: 'Falha no sensor',
        message: `${deviceName}: o sensor não está retornando leituras válidas (${String(d.status ?? '?')}). Verifique a instalação e o cabo.`,
      };
    case 'DEVICE_OFFLINE':
      return {
        title: 'Dispositivo sem conexão',
        message: `${deviceName}: sem comunicação há ${String(d.minutes ?? '?')} min. Verifique a energia e o Wi-Fi.`,
      };
    case 'DEVICE_BACK_ONLINE':
      return { title: 'Dispositivo reconectado', message: `${deviceName} voltou a se comunicar.` };
  }
}

/** Extrai as configurações do motor a partir do device_config. */
export function settingsFromConfig(c: {
  low_level_threshold_pct: number;
  hysteresis_pct: number;
  timezone?: string;
  abnormal_drop?: {
    enabled?: boolean;
    threshold_pct?: number;
    night_window_start?: string;
    night_window_end?: string;
  };
}): AlertSettings {
  return {
    lowThresholdPct: c.low_level_threshold_pct,
    hysteresisPct: c.hysteresis_pct,
    timezone: c.timezone ?? 'America/Sao_Paulo',
    abnormal: {
      enabled: c.abnormal_drop?.enabled ?? false,
      thresholdPct: c.abnormal_drop?.threshold_pct ?? 6,
      start: c.abnormal_drop?.night_window_start ?? '01:00',
      end: c.abnormal_drop?.night_window_end ?? '05:00',
    },
  };
}
