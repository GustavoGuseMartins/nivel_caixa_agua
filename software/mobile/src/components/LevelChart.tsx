import { useState } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { TelemetryPoint } from '@/lib/api/types';
import { chartGeometry } from '@/lib/chart';

import { colors } from './theme';

const H = 180;
const LEFT = 34;

export function LevelChart({
  points,
  from,
  to,
  lowThresholdPct,
  maxGapMs,
}: {
  points: TelemetryPoint[];
  from: number;
  to: number;
  lowThresholdPct?: number;
  maxGapMs?: number;
}) {
  const [width, setWidth] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width);
  const plotW = Math.max(0, width - LEFT);
  const g = chartGeometry(points, from, to, { width: plotW, height: H, maxGapMs });
  const y = (pct: number) => 4 + (1 - pct / 100) * (H - 8);
  const hasData = points.some((p) => p.level_pct !== null);

  return (
    <View onLayout={onLayout} accessibilityLabel="Gráfico do nível">
      {width > 0 && (
        <Svg width={width} height={H}>
          {[0, 50, 100].map((v) => (
            <Line key={v} x1={LEFT} x2={width} y1={y(v)} y2={y(v)} stroke={colors.border} strokeWidth={1} />
          ))}
          {[0, 50, 100].map((v) => (
            <SvgText key={`t${v}`} x={LEFT - 6} y={y(v) + 4} fontSize={11} fill={colors.muted} textAnchor="end">
              {`${v}%`}
            </SvgText>
          ))}
          {lowThresholdPct !== undefined && (
            <Line x1={LEFT} x2={width} y1={y(lowThresholdPct)} y2={y(lowThresholdPct)} stroke={colors.warn} strokeDasharray="4 4" />
          )}
          <Path d={g.band} fill={colors.waterBand} transform={`translate(${LEFT},0)`} />
          <Path d={g.line} stroke={colors.water} strokeWidth={2} fill="none" transform={`translate(${LEFT},0)`} />
          {g.dots.map((d, i) => (
            <Circle key={i} cx={d.x + LEFT} cy={d.y} r={2.5} fill={colors.water} />
          ))}
        </Svg>
      )}
      {!hasData && <Text style={{ color: colors.muted, textAlign: 'center', marginTop: -H / 2 - 10 }}>Sem leituras neste período</Text>}
    </View>
  );
}
