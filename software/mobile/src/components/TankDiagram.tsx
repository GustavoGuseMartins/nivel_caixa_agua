import { View } from 'react-native';
import Svg, { Line, Path, Rect, Text as SvgText } from 'react-native-svg';

import { formatCm } from '@/lib/format';

import { colors } from './theme';

const arrow = (x: number, y1: number, y2: number) =>
  `M${x} ${y1} V${y2} M${x - 4} ${y1 + 6} L${x} ${y1} L${x + 4} ${y1 + 6} M${x - 4} ${y2 - 6} L${x} ${y2} L${x + 4} ${y2 - 6}`;

/** Mostra de onde até onde medir: as duas distâncias saem da face do sensor. */
export function TankDiagram({ emptyMm, fullMm }: { emptyMm?: number; fullMm?: number }) {
  const label = (name: string, mm?: number) => (mm !== undefined && Number.isFinite(mm) ? `${name}: ${formatCm(mm)}` : name);
  const SENSOR = 26;
  const FULL = 62;
  const BOTTOM = 168;
  return (
    <View
      style={{ alignItems: 'center' }}
      accessible
      accessibilityRole="image"
      accessibilityLabel="Desenho da caixa: o sensor fica na tampa. “Cheia” é a distância do sensor até a água no nível máximo; “vazia” é a distância do sensor até o fundo."
    >
      <Svg width="100%" height={184} viewBox="0 0 320 184">
        <Path d={`M50 20 H270 L256 ${BOTTOM} H64 Z`} fill="#EEF3F8" stroke={colors.border} strokeWidth={2} />
        <Path d={`M54 ${FULL} H266 L256 ${BOTTOM} H64 Z`} fill={colors.waterBand} />
        <Line x1={54} x2={266} y1={FULL} y2={FULL} stroke={colors.water} strokeWidth={2} />
        <Rect x={138} y={8} width={44} height={SENSOR - 8} rx={4} fill={colors.text} />
        <Line x1={84} x2={236} y1={SENSOR} y2={SENSOR} stroke={colors.muted} strokeDasharray="3 3" />
        <Path d={arrow(96, SENSOR, FULL)} stroke={colors.primary} strokeWidth={2} fill="none" />
        <SvgText x={106} y={50} fontSize={13} fontWeight="600" fill={colors.primary}>
          {label('Cheia', fullMm)}
        </SvgText>
        <Path d={arrow(224, SENSOR, BOTTOM)} stroke={colors.text} strokeWidth={2} fill="none" />
        <SvgText x={214} y={118} fontSize={13} fontWeight="600" fill={colors.text} textAnchor="end">
          {label('Vazia', emptyMm)}
        </SvgText>
      </Svg>
    </View>
  );
}
