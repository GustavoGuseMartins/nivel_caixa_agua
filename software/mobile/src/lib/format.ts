/** Textos e formatação em pt-BR. */
import type { AlertType, DeviceSummary, SensorStatus } from './api/types';

const nf0 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

export function formatPct(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? `${nf0.format(v)}%` : '—';
}

export function formatLiters(v: number | null | undefined): string {
  return typeof v === 'number' && Number.isFinite(v) ? `${nf0.format(v)} L` : '—';
}

const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, useGrouping: false });

/** O contrato usa mm; na tela tudo é em cm, com até uma casa. */
export function formatCm(mm: number): string {
  return `${nf1.format(mm / 10)} cm`;
}

/** Texto para um campo em cm ("41,3"). */
export function mmToCmText(mm: number | null | undefined): string {
  return typeof mm === 'number' && Number.isFinite(mm) ? nf1.format(mm / 10) : '';
}

/** Campo em cm ("41,3" ou "41.3") para mm inteiros; NaN se não for um número. */
export function parseCmToMm(text: string): number {
  const t = text.trim().replace(',', '.');
  return /^\d+(\.\d*)?$/.test(t) ? Math.round(Number(t) * 10) : NaN;
}

/** "agora", "há 5 min", "há 3 h", "há 2 dias". */
export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'nunca';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return 'agora';
  const m = Math.floor(s / 60);
  if (m < 60) return `há ${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'há 1 dia' : `há ${d} dias`;
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export const SENSOR_STATUS_LABEL: Record<SensorStatus, string> = {
  OK: 'Sensor OK',
  SENSOR_TIMEOUT: 'Sensor não responde',
  CHECKSUM_ERROR: 'Erro de comunicação com o sensor',
  OUT_OF_RANGE: 'Leitura fora da faixa',
};

export const ALERT_TYPE_LABEL: Record<AlertType, string> = {
  LOW_LEVEL: 'Nível baixo',
  ABNORMAL_DROP: 'Queda anormal de nível',
  SENSOR_FAILURE: 'Falha no sensor',
  DEVICE_OFFLINE: 'Sem conexão',
  DEVICE_BACK_ONLINE: 'Reconectado',
};

export type Tone = 'ok' | 'warn' | 'bad' | 'muted';

/** Resumo de uma linha para o cartão do monitor. */
export function deviceHealth(d: DeviceSummary, lowThresholdPct?: number): { label: string; tone: Tone } {
  if (!d.online) {
    if (d.connection_state === 'shutdown') return { label: 'Desligado pelo botão', tone: 'muted' };
    return { label: d.last_seen_at ? `Sem conexão (${timeAgo(d.last_seen_at)})` : 'Aguardando primeira conexão', tone: 'bad' };
  }
  if (d.sensor_status && d.sensor_status !== 'OK') return { label: SENSOR_STATUS_LABEL[d.sensor_status], tone: 'bad' };
  if (d.config_error) return { label: 'Configuração recusada pelo monitor', tone: 'warn' };
  if (lowThresholdPct !== undefined && d.level_pct !== null && d.level_pct <= lowThresholdPct) {
    return { label: 'Nível baixo', tone: 'warn' };
  }
  return { label: `Atualizado ${timeAgo(d.last_reading_at)}`, tone: 'ok' };
}

const STALE_READING_MS = 60 * 60_000;

/**
 * A última leitura não representa mais o nível de agora: o monitor está sem
 * conexão ou faz mais de 1 h que não envia (o envio normal é de 5 a 15 min).
 */
export function readingIsStale(d: DeviceSummary, now = Date.now()): boolean {
  if (d.level_pct === null) return false;
  return !d.online || !d.last_reading_at || now - Date.parse(d.last_reading_at) > STALE_READING_MS;
}

/** Configuração alterada no app e ainda não confirmada pelo aparelho. */
export function configPending(d: DeviceSummary): boolean {
  return d.config_version !== null && d.config_acked_version !== d.config_version && !d.config_error;
}

export function signalLabel(rssi: number | null): string {
  if (rssi === null) return '—';
  if (rssi >= -60) return 'Ótimo';
  if (rssi >= -70) return 'Bom';
  if (rssi >= -80) return 'Fraco';
  return 'Muito fraco';
}
