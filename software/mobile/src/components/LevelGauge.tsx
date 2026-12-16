import { Text, View } from 'react-native';
import Svg, { ClipPath, Defs, Line, Rect } from 'react-native-svg';

import { formatLiters, formatPct } from '@/lib/format';

import { colors } from './theme';

/** Caixa estilizada com o nível. Sem leitura válida, mostra "—" (nunca 0 %). */
export function LevelGauge({
  levelPct,
  volumeL,
  lowThresholdPct,
  size = 140,
}: {
  levelPct: number | null;
  volumeL?: number | null;
  lowThresholdPct?: number;
  size?: number;
}) {
  const w = size * 0.8;
  const h = size;
  const inner = h - 8;
  const pct = levelPct === null ? 0 : Math.max(0, Math.min(100, levelPct));
  const fillH = (inner * pct) / 100;
  const low = lowThresholdPct !== undefined && levelPct !== null && levelPct <= lowThresholdPct;
  const thrY = lowThresholdPct === undefined ? null : 4 + inner * (1 - lowThresholdPct / 100);

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 20 }} accessibilityLabel={`Nível ${formatPct(levelPct)}`}>
      <Svg width={w} height={h}>
        <Defs>
          <ClipPath id="tank">
            <Rect x={4} y={4} width={w - 8} height={inner} rx={10} />
          </ClipPath>
        </Defs>
        <Rect x={4} y={4} width={w - 8} height={inner} rx={10} fill="#EEF3F8" />
        {levelPct !== null && (
          <Rect x={4} y={4 + inner - fillH} width={w - 8} height={fillH} fill={low ? colors.warn : colors.water} clipPath="url(#tank)" />
        )}
        {thrY !== null && <Line x1={4} x2={w - 4} y1={thrY} y2={thrY} stroke={colors.warn} strokeDasharray="4 4" strokeWidth={1.5} />}
        <Rect x={4} y={4} width={w - 8} height={inner} rx={10} fill="none" stroke={colors.border} strokeWidth={2} />
      </Svg>
      <View>
        <Text style={{ fontSize: 44, fontWeight: '700', color: low ? colors.warn : colors.text }}>{formatPct(levelPct)}</Text>
        {volumeL !== undefined && volumeL !== null && <Text style={{ fontSize: 18, color: colors.muted }}>{formatLiters(volumeL)}</Text>}
      </View>
    </View>
  );
}
