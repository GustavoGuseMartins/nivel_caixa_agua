import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { Tone } from '@/lib/format';

import { colors, radius, space } from './theme';

export function Screen({ children, scroll = true }: { children: ReactNode; scroll?: boolean }) {
  return (
    <SafeAreaView style={s.screen} edges={['bottom', 'left', 'right']}>
      {scroll ? (
        <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
          {children}
        </ScrollView>
      ) : (
        <View style={[s.content, { flex: 1 }]}>{children}</View>
      )}
    </SafeAreaView>
  );
}

export function Title({ children }: { children: ReactNode }) {
  return <Text style={s.title}>{children}</Text>;
}

export function P({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
  return <Text style={[s.p, muted && { color: colors.muted }, style]}>{children}</Text>;
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

type Variant = 'primary' | 'secondary' | 'danger';

export function Button({
  title,
  onPress,
  variant = 'primary',
  loading,
  disabled,
  testID,
}: {
  title: string;
  onPress: () => void;
  variant?: Variant;
  loading?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={off ? undefined : onPress}
      style={({ pressed }) => [s.btn, s[`btn_${variant}`], off && { opacity: 0.5 }, pressed && { opacity: 0.8 }]}
    >
      {loading ? (
        <ActivityIndicator color={variant === 'primary' ? colors.primaryText : colors.primary} />
      ) : (
        <Text style={[s.btnText, variant !== 'primary' && { color: variant === 'danger' ? colors.danger : colors.primary }]}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

export function Field({ label, error, hint, ...props }: TextInputProps & { label: string; error?: string; hint?: string }) {
  return (
    <View style={{ marginBottom: space.md }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={[s.input, error && { borderColor: colors.bad }]}
        {...props}
      />
      {error ? <Text style={s.error}>{error}</Text> : hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

export function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={s.row}>
      <Text style={[s.p, { flex: 1 }]}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

export function Banner({ tone = 'bad', children }: { tone?: Tone | 'info'; children: ReactNode }) {
  const c = tone === 'info' ? colors.primary : tone === 'ok' ? colors.ok : tone === 'warn' ? colors.warn : tone === 'muted' ? colors.muted : colors.bad;
  return (
    <View accessibilityRole="alert" style={[s.banner, { borderColor: c }]}>
      <Text style={[s.p, { color: c }]}>{children}</Text>
    </View>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ key: K; label: string }>;
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={s.segmented} accessibilityRole="tablist">
      {options.map((o) => (
        <Pressable
          key={o.key}
          accessibilityRole="tab"
          accessibilityState={{ selected: o.key === value }}
          onPress={() => onChange(o.key)}
          style={[s.segment, o.key === value && s.segmentOn]}
        >
          <Text style={[s.segmentText, o.key === value && { color: colors.primaryText }]}>{o.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export function Dot({ tone }: { tone: Tone }) {
  const c = tone === 'ok' ? colors.ok : tone === 'warn' ? colors.warn : tone === 'bad' ? colors.bad : colors.muted;
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c, marginRight: space.sm }} />;
}

export function Loading() {
  return (
    <View style={{ padding: space.xl, alignItems: 'center' }}>
      <ActivityIndicator color={colors.primary} />
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: space.lg, gap: space.md },
  title: { fontSize: 22, fontWeight: '700', color: colors.text },
  p: { fontSize: 15, color: colors.text, lineHeight: 21 },
  card: { backgroundColor: colors.card, borderRadius: radius, padding: space.lg, borderWidth: 1, borderColor: colors.border },
  btn: { borderRadius: radius, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', minHeight: 48 },
  btn_primary: { backgroundColor: colors.primary },
  btn_secondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.primary },
  btn_danger: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.danger },
  btnText: { color: colors.primaryText, fontSize: 16, fontWeight: '600' },
  label: { fontSize: 14, color: colors.muted, marginBottom: space.xs },
  input: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius,
    paddingHorizontal: space.md,
    paddingVertical: 12,
    fontSize: 16,
    color: colors.text,
  },
  error: { color: colors.bad, fontSize: 13, marginTop: space.xs },
  hint: { color: colors.muted, fontSize: 13, marginTop: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: space.sm },
  banner: { borderWidth: 1, borderRadius: radius, padding: space.md, backgroundColor: colors.card },
  segmented: { flexDirection: 'row', borderWidth: 1, borderColor: colors.primary, borderRadius: radius, overflow: 'hidden' },
  segment: { flex: 1, paddingVertical: 8, alignItems: 'center' },
  segmentOn: { backgroundColor: colors.primary },
  segmentText: { color: colors.primary, fontWeight: '600' },
});
