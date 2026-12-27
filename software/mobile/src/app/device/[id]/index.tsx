import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { Alert as RNAlert, RefreshControl, ScrollView, Text, View } from 'react-native';

import { LevelChart } from '@/components/LevelChart';
import { LevelGauge } from '@/components/LevelGauge';
import { colors, space } from '@/components/theme';
import { Banner, Button, Card, Dot, Loading, P, Segmented } from '@/components/ui';
import type { Command } from '@/lib/api/types';
import { RANGES, type RangeKey } from '@/lib/chart';
import { configPending, deviceHealth, formatDateTime, readingIsStale, signalLabel, timeAgo } from '@/lib/format';
import { clearPendingSetup, usePendingSetup } from '@/lib/pendingSetup';
import { errorMessage, useSession } from '@/lib/session';

export default function DeviceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const qc = useQueryClient();
  const setup = usePendingSetup(api, id);
  const confirmSetup = useMutation({ mutationFn: setup.sync });
  const [range, setRange] = useState<RangeKey>('24h');

  const device = useQuery({ queryKey: ['device', id], queryFn: () => api.getDevice(id), refetchInterval: 30_000 });
  const config = useQuery({ queryKey: ['config', id], queryFn: () => api.getConfig(id) });
  const alerts = useQuery({ queryKey: ['alerts', id], queryFn: () => api.alerts(id, 20) });

  // A janela é recalculada quando o usuário troca o período ou atualiza.
  const [refreshKey, setRefreshKey] = useState(0);
  const window = useMemo(() => {
    const to = Date.now();
    return { from: to - RANGES[range].ms, to };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, refreshKey]);
  const history = useQuery({
    queryKey: ['telemetry', id, range, window.to],
    queryFn: () => api.telemetry(id, new Date(window.from), new Date(window.to), RANGES[range].resolution),
  });

  const command = useMutation({
    mutationFn: (cmd: Command) => api.sendCommand(id, cmd),
    onSuccess: (_r, cmd) => {
      const msg: Record<Command, string> = {
        measure_now: 'O monitor vai medir e enviar agora. Atualize em alguns segundos.',
        reboot: 'O monitor vai reiniciar.',
        ota_check: 'O monitor vai procurar uma versão nova do firmware.',
      };
      RNAlert.alert('Comando enviado', msg[cmd]);
    },
    onError: (err) => RNAlert.alert('Não foi possível enviar', errorMessage(err)),
  });

  const remove = useMutation({
    mutationFn: () => api.deleteDevice(id),
    onSuccess: async () => {
      await clearPendingSetup(id);
      await qc.invalidateQueries({ queryKey: ['devices'] });
      router.back();
    },
    onError: (err) => RNAlert.alert('Erro', errorMessage(err)),
  });

  const refresh = () => {
    setRefreshKey((k) => k + 1);
    void device.refetch();
    void alerts.refetch();
  };

  if (device.isLoading) return <Loading />;
  if (device.error || !device.data) return <Banner>{errorMessage(device.error)}</Banner>;
  const d = device.data;
  const low = config.data?.low_level_threshold_pct;
  const health = deviceHealth(d, low);

  const confirmRemove = () =>
    RNAlert.alert(
      'Remover monitor?',
      'O histórico e os alertas serão apagados e o monitor deixa de enviar dados. Para usá-lo de novo, será preciso parear outra vez.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Remover', style: 'destructive', onPress: () => remove.mutate() },
      ],
    );

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: space.lg, gap: space.md }}
      refreshControl={<RefreshControl refreshing={device.isRefetching} onRefresh={refresh} />}
    >
      <Stack.Screen options={{ title: d.name }} />

      {setup.pending && (
        <Card style={{ gap: space.sm }}>
          <Banner tone="warn">
            As medidas desta caixa ainda não foram salvas no servidor. Até lá, a porcentagem e os alertas podem estar errados.
          </Banner>
          {confirmSetup.error && <P muted>{errorMessage(confirmSetup.error)}</P>}
          <Button title="Salvar as medidas agora" onPress={() => confirmSetup.mutate()} loading={confirmSetup.isPending} />
        </Card>
      )}

      <Card>
        <LevelGauge
          levelPct={d.level_pct}
          volumeL={d.volume_l}
          lowThresholdPct={low}
          staleSince={readingIsStale(d) ? timeAgo(d.last_reading_at) : undefined}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: space.md }}>
          <Dot tone={health.tone} />
          <Text style={{ color: colors.muted, flexShrink: 1 }}>{health.label}</Text>
        </View>
        {d.config_error && <Banner tone="warn">O monitor recusou a última configuração ({d.config_error}). Revise as medidas.</Banner>}
        {configPending(d) && <P muted>Configuração nova aguardando o monitor confirmar.</P>}
      </Card>

      <Card>
        <Segmented
          options={(Object.keys(RANGES) as RangeKey[]).map((k) => ({ key: k, label: RANGES[k].label }))}
          value={range}
          onChange={setRange}
        />
        <View style={{ marginTop: space.md }}>
          {history.isLoading ? (
            <Loading />
          ) : history.error ? (
            <Banner>{errorMessage(history.error)}</Banner>
          ) : (
            <LevelChart points={history.data?.points ?? []} from={window.from} to={window.to} lowThresholdPct={low} maxGapMs={RANGES[range].gapMs} />
          )}
        </View>
      </Card>

      <Card style={{ gap: space.sm }}>
        <Text style={{ fontWeight: '600', fontSize: 16 }}>Alertas recentes</Text>
        {alerts.data?.length ? (
          alerts.data.map((a) => (
            <View key={a.id} style={{ paddingVertical: space.xs }}>
              <Text style={{ fontWeight: '600' }}>{a.title}</Text>
              <P muted>{a.message}</P>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{formatDateTime(a.created_at)}</Text>
            </View>
          ))
        ) : (
          <P muted>{alerts.isLoading ? 'Carregando…' : 'Nenhum alerta.'}</P>
        )}
      </Card>

      <Card style={{ gap: space.xs }}>
        <P muted>Sinal Wi-Fi: {signalLabel(d.rssi)}{d.rssi !== null ? ` (${d.rssi} dBm)` : ''}</P>
        <P muted>Última comunicação: {timeAgo(d.last_seen_at)}</P>
        <P muted>Firmware: {d.fw_version ?? '—'}</P>
        <P muted>ID: {d.device_id}</P>
      </Card>

      <Button title="Configurações" onPress={() => router.push({ pathname: '/device/[id]/config', params: { id } })} />
      <Button title="Medir agora" variant="secondary" onPress={() => command.mutate('measure_now')} loading={command.isPending} disabled={!d.online} />
      <Button title="Trocar Wi-Fi" variant="secondary" onPress={() => router.push({ pathname: '/device/[id]/wifi', params: { id } })} />
      <Button title="Procurar atualização" variant="secondary" onPress={() => command.mutate('ota_check')} disabled={!d.online || command.isPending} />
      <Button title="Remover monitor" variant="danger" onPress={confirmRemove} loading={remove.isPending} />
    </ScrollView>
  );
}
