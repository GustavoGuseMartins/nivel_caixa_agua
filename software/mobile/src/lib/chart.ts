/**
 * Geometria do gráfico de nível (SVG): linha do nível médio e faixa
 * mínimo–máximo. Pontos sem leitura (falha do sensor) e períodos sem dados
 * (monitor desligado ou sem rede) quebram a linha em vez de ligar os vizinhos
 * ou cair para 0 %.
 */
import type { Resolution, TelemetryPoint } from './api/types';

export interface ChartBox {
  width: number;
  height: number;
  padTop?: number;
  padBottom?: number;
  /** Pontos mais distantes que isto não são ligados. */
  maxGapMs?: number;
}

export interface ChartGeometry {
  line: string;
  band: string;
  /** Pontos isolados (segmentos de um ponto só), para desenhar como círculo. */
  dots: Array<{ x: number; y: number }>;
}

export function chartGeometry(points: TelemetryPoint[], from: number, to: number, box: ChartBox): ChartGeometry {
  const padTop = box.padTop ?? 4;
  const padBottom = box.padBottom ?? 4;
  const h = box.height - padTop - padBottom;
  const span = Math.max(1, to - from);
  const x = (t: string) => ((Date.parse(t) - from) / span) * box.width;
  const y = (pct: number) => padTop + (1 - Math.min(100, Math.max(0, pct)) / 100) * h;
  const r = (n: number) => Math.round(n * 10) / 10;

  const segments: TelemetryPoint[][] = [];
  let cur: TelemetryPoint[] = [];
  for (const p of points) {
    if (p.level_pct === null) {
      if (cur.length) segments.push(cur);
      cur = [];
    } else {
      const prev = cur[cur.length - 1];
      if (prev && box.maxGapMs !== undefined && Date.parse(p.t) - Date.parse(prev.t) > box.maxGapMs) {
        segments.push(cur);
        cur = [];
      }
      cur.push(p);
    }
  }
  if (cur.length) segments.push(cur);

  let line = '';
  let band = '';
  const dots: ChartGeometry['dots'] = [];
  for (const seg of segments) {
    if (seg.length === 1) {
      dots.push({ x: r(x(seg[0]!.t)), y: r(y(seg[0]!.level_pct!)) });
      continue;
    }
    line += seg.map((p, i) => `${i ? 'L' : 'M'}${r(x(p.t))} ${r(y(p.level_pct!))}`).join(' ') + ' ';
    const top = seg.map((p, i) => `${i ? 'L' : 'M'}${r(x(p.t))} ${r(y(p.level_max_pct ?? p.level_pct!))}`).join(' ');
    const bottom = [...seg]
      .reverse()
      .map((p) => `L${r(x(p.t))} ${r(y(p.level_min_pct ?? p.level_pct!))}`)
      .join(' ');
    band += `${top} ${bottom} Z `;
  }
  return { line: line.trim(), band: band.trim(), dots };
}

export type RangeKey = '24h' | '7d' | '30d';

/**
 * gapMs: a partir de quanto tempo sem dados a linha quebra. Em 24 h a folga é
 * maior porque o envio pode ser a cada 15 min e pular um intervalo é normal.
 */
export const RANGES: Record<RangeKey, { label: string; ms: number; resolution: Resolution; gapMs: number }> = {
  '24h': { label: '24 h', ms: 24 * 3600_000, resolution: '15m', gapMs: 40 * 60_000 },
  '7d': { label: '7 dias', ms: 7 * 86400_000, resolution: '1h', gapMs: 90 * 60_000 },
  '30d': { label: '30 dias', ms: 30 * 86400_000, resolution: '1d', gapMs: 36 * 3600_000 },
};
