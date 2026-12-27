import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text } from 'react-native';

import { colors, space } from '@/components/theme';
import { TankDiagram } from '@/components/TankDiagram';
import { Banner, Button, Card, Field, Loading, P, Screen, Segmented, Toggle } from '@/components/ui';
import type { DeviceConfig } from '@/lib/api/types';
import { ABNORMAL_DROP_HELP, fromForm, mergeForm, toForm, type ConfigForm, type FormErrors, type GeometryType } from '@/lib/configForm';
import { parseCmToMm } from '@/lib/format';
import { clearPendingSetup, pendingSetupQueryKey } from '@/lib/pendingSetup';
import { errorMessage, useSession } from '@/lib/session';

const GEOMETRIES: Array<{ key: GeometryType; label: string }> = [
  { key: 'none', label: 'Só %' },
  { key: 'frustum', label: 'Cônica' },
  { key: 'cylinder', label: 'Cilíndrica' },
  { key: 'rectangular', label: 'Retang.' },
];

export default function ConfigScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['config', id], queryFn: () => api.getConfig(id) });
  const dev = useQuery({ queryKey: ['device', id], queryFn: () => api.getDevice(id) });

  // Config de onde o formulário partiu. Não é q.data: ela pode ser atualizada em
  // segundo plano, e salvar com a versão nova e os campos velhos apagaria a
  // mudança feita por outro celular sem o servidor acusar conflito.
  const [base, setBase] = useState<DeviceConfig | null>(null);
  const [form, setForm] = useState<ConfigForm | null>(null);
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<FormErrors>({});
  const [banner, setBanner] = useState<string | null>(null);

  useEffect(() => {
    if (q.data && !form) {
      setBase(q.data);
      setForm(toForm(q.data));
    }
  }, [q.data, form]);
  useEffect(() => {
    if (dev.data && !name) setName(dev.data.name);
  }, [dev.data, name]);

  const save = useMutation({
    mutationFn: async (cfg: DeviceConfig) => {
      if (dev.data && name.trim() && name.trim() !== dev.data.name) await api.renameDevice(id, name.trim());
      return api.putConfig(id, cfg);
    },
    onSuccess: async (saved) => {
      qc.setQueryData(['config', id], saved);
      // As medidas salvas aqui substituem as que ficaram pendentes do pareamento.
      await clearPendingSetup(id);
      await qc.invalidateQueries({ queryKey: pendingSetupQueryKey(id) });
      await qc.invalidateQueries({ queryKey: ['device', id] });
      await qc.invalidateQueries({ queryKey: ['devices'] });
      router.back();
    },
    onError: async (err) => {
      setBanner(errorMessage(err));
      if ((err as { status?: number }).status === 409) {
        const fresh = (await q.refetch()).data;
        if (fresh && base && form) {
          setForm(mergeForm(base, form, fresh));
          setBase(fresh);
        }
      }
    },
  });

  if (q.isLoading || !form || !base) return q.error ? <Banner>{errorMessage(q.error)}</Banner> : <Loading />;

  const set = <K extends keyof ConfigForm>(k: K) => (v: ConfigForm[K]) => setForm({ ...form, [k]: v });
  const numProps = (k: keyof ConfigForm) => ({
    value: form[k] as string,
    onChangeText: set(k) as (v: string) => void,
    keyboardType: 'decimal-pad' as const,
    error: errors[k],
  });

  const submit = () => {
    setBanner(null);
    const r = fromForm(base, form);
    setErrors(r.errors);
    if (r.config) save.mutate(r.config);
    else setBanner('Corrija os campos destacados.');
  };

  return (
    <Screen>
      {banner && <Banner>{banner}</Banner>}
      <Field label="Nome" value={name} onChangeText={setName} maxLength={60} />

      <Card>
        <Text style={{ fontWeight: '600', fontSize: 16, marginBottom: space.sm }}>Medidas da caixa</Text>
        <P muted style={{ marginBottom: space.md }}>Distâncias medidas da face do sensor até a água.</P>
        <TankDiagram emptyMm={parseCmToMm(form.d_empty_cm)} fullMm={parseCmToMm(form.d_full_cm)} />
        <Field label="Caixa vazia (cm) — até o fundo" {...numProps('d_empty_cm')} />
        <Field label="Caixa cheia (cm) — até o nível máximo" {...numProps('d_full_cm')} />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', fontSize: 16, marginBottom: space.sm }}>Formato (para estimar litros)</Text>
        <Segmented options={GEOMETRIES} value={form.geometry} onChange={set('geometry')} />
        {form.geometry !== 'none' && (
          <>
            <Field
              label={form.geometry === 'rectangular' ? 'Largura (cm)' : form.geometry === 'frustum' ? 'Diâmetro do fundo (cm)' : 'Diâmetro (cm)'}
              {...numProps('a_cm')}
            />
            {form.geometry !== 'cylinder' && (
              <Field label={form.geometry === 'rectangular' ? 'Comprimento (cm)' : 'Diâmetro no nível cheio (cm)'} {...numProps('b_cm')} />
            )}
            <Field label="Capacidade de catálogo (L, opcional)" {...numProps('nominal_liters')} />
          </>
        )}
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', fontSize: 16, marginBottom: space.sm }}>Alertas</Text>
        <Field label="Avisar quando o nível ficar abaixo de (%)" {...numProps('low_level_threshold_pct')} />
        <Field
          label="Histerese (%)"
          hint="Depois do alerta, só avisa de novo quando o nível subir este tanto acima do limite."
          {...numProps('hysteresis_pct')}
        />
        <Toggle label="Alerta de queda anormal de nível" value={form.abnormal_enabled} onChange={set('abnormal_enabled')} />
        <P muted>{ABNORMAL_DROP_HELP}</P>
        {form.abnormal_enabled && (
          <>
            <Field label="Queda mínima (pontos %)" {...numProps('abnormal_threshold_pct')} />
            <Field label="Início da janela (HH:MM)" value={form.night_start} onChangeText={set('night_start')} error={errors.night_start} />
            <Field label="Fim da janela (HH:MM)" value={form.night_end} onChangeText={set('night_end')} error={errors.night_end} />
          </>
        )}
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', fontSize: 16, marginBottom: space.sm }}>Avançado</Text>
        <Field label="Enviar a cada (min, 5 a 15)" {...numProps('report_interval_min')} />
        <Field label="Medir a cada (s, 15 a 300)" {...numProps('measure_interval_s')} />
      </Card>

      <Button title="Salvar" onPress={submit} loading={save.isPending} testID="config-save" />
      <Text style={{ color: colors.muted, textAlign: 'center' }}>O monitor aplica a configuração quando estiver conectado.</Text>
    </Screen>
  );
}
