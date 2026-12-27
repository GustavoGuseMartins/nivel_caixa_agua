import { useQuery } from '@tanstack/react-query';
import { router, Stack } from 'expo-router';
import { Alert, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, space } from '@/components/theme';
import { Banner, Button, Card, Dot, Loading, P } from '@/components/ui';
import type { DeviceSummary } from '@/lib/api/types';
import { deviceHealth, formatLiters, formatPct, readingIsStale, timeAgo } from '@/lib/format';
import { usePendingSetup } from '@/lib/pendingSetup';
import { errorMessage, useSession } from '@/lib/session';

function DeviceCard({ d }: { d: DeviceSummary }) {
  const { api } = useSession();
  const { pending } = usePendingSetup(api, d.device_id);
  const health = pending ? { label: 'Medidas da caixa não confirmadas', tone: 'warn' as const } : deviceHealth(d);
  const stale = readingIsStale(d);
  return (
    <Pressable onPress={() => router.push({ pathname: '/device/[id]', params: { id: d.device_id } })} accessibilityRole="button">
      <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{d.name}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.xs }}>
            <Dot tone={health.tone} />
            <Text style={{ color: colors.muted, flexShrink: 1 }}>{health.label}</Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: stale ? 20 : 28, fontWeight: '700', color: stale ? colors.muted : colors.text }}>{formatPct(d.level_pct)}</Text>
          {stale && <Text style={{ color: colors.muted, fontSize: 12 }}>{timeAgo(d.last_reading_at)}</Text>}
          {!stale && d.volume_l !== null && <Text style={{ color: colors.muted }}>{formatLiters(d.volume_l)}</Text>}
        </View>
      </Card>
    </Pressable>
  );
}

export default function Home() {
  const { api, signOut } = useSession();
  const q = useQuery({ queryKey: ['devices'], queryFn: () => api.listDevices(), refetchInterval: 60_000 });

  const confirmSignOut = () =>
    Alert.alert('Sair da conta?', 'Este celular deixa de receber os alertas.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Sair', style: 'destructive', onPress: () => void signOut() },
    ]);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['bottom']}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={confirmSignOut} accessibilityRole="button" hitSlop={10}>
              <Text style={{ color: colors.primary, fontSize: 16 }}>Sair</Text>
            </Pressable>
          ),
        }}
      />
      <FlatList
        data={q.data ?? []}
        keyExtractor={(d) => d.device_id}
        renderItem={({ item }) => <DeviceCard d={item} />}
        contentContainerStyle={{ padding: space.lg, gap: space.md }}
        refreshControl={<RefreshControl refreshing={q.isRefetching} onRefresh={() => void q.refetch()} />}
        ListHeaderComponent={q.error ? <Banner>{errorMessage(q.error)}</Banner> : undefined}
        ListEmptyComponent={
          q.isLoading ? (
            <Loading />
          ) : (
            <Card>
              <P>Nenhum monitor ainda.</P>
              <P muted>Instale o monitor na tampa da caixa, ligue na tomada e toque em “Adicionar monitor”.</P>
            </Card>
          )
        }
        ListFooterComponent={<Button title="Adicionar monitor" onPress={() => router.push('/add')} testID="add-device" />}
      />
    </SafeAreaView>
  );
}
