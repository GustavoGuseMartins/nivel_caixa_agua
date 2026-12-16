/**
 * Assistente de pareamento (docs/ble_protocol.md, seção 4).
 * Etapas: código da etiqueta -> busca BLE -> conexão (Security 2) ->
 * medidas -> Wi-Fi -> nome -> vínculo -> pronto.
 */
import { useQueryClient } from '@tanstack/react-query';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';

import { colors, space } from '@/components/theme';
import { Banner, Button, Card, Field, P, Screen, Title } from '@/components/ui';
import { API_URL } from '@/lib/env';
import { formatMm } from '@/lib/format';
import { connectDevice, ensureBlePermissions, searchDevices } from '@/lib/onboarding/espPort';
import {
  bindDevice,
  dedupeNetworks,
  finishOnServer,
  measureNow,
  parseLabelQr,
  readDevInfo,
  setCalibration,
  validateCalibration,
  type BindPhase,
  type DevInfo,
  type ProvDevice,
  type WifiNetwork,
} from '@/lib/onboarding/flow';
import { errorMessage, useSession } from '@/lib/session';

type Step = 'intro' | 'qr' | 'search' | 'calib' | 'wifi' | 'name' | 'binding' | 'done';

const PHASE_LABEL: Record<BindPhase, string> = {
  claim: 'Preparando o vínculo…',
  wifi: 'Conectando o monitor ao Wi-Fi…',
  cloud: 'Registrando o monitor na sua conta…',
  done: 'Pronto!',
};

export default function AddDevice() {
  const { api } = useSession();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('intro');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [pop, setPop] = useState('');
  const [labelName, setLabelName] = useState<string | undefined>();
  const [found, setFound] = useState<string[]>([]);
  const dev = useRef<(ProvDevice & { onDisconnected(cb: () => void): () => void }) | null>(null);
  const [info, setInfo] = useState<DevInfo | null>(null);

  const [dEmpty, setDEmpty] = useState('');
  const [dFull, setDFull] = useState('');
  const [networks, setNetworks] = useState<WifiNetwork[]>([]);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState("Caixa d'água");
  const [phase, setPhase] = useState<BindPhase | null>(null);
  const [bound, setBound] = useState(false);

  const [camPerm, requestCamPerm] = useCameraPermissions();
  const scanned = useRef(false);

  // Fecha a sessão BLE ao sair da tela.
  useEffect(() => () => dev.current?.disconnect(), []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const search = () =>
    run(async () => {
      setStep('search');
      setFound([]);
      await ensureBlePermissions();
      const names = await searchDevices();
      setFound(names);
      if (labelName && names.includes(labelName)) await connect(labelName);
      else if (names.length === 0) setError('Nenhum monitor em modo de pareamento por perto. Segure o botão por 3 s até o LED piscar rápido.');
    });

  const connect = async (deviceName: string) => {
    const d = await connectDevice(deviceName, pop.trim());
    dev.current = d;
    d.onDisconnected(() => {
      if (!bound) {
        dev.current = null;
        setError('A conexão com o monitor caiu. Aproxime o celular e comece de novo.');
        setStep('intro');
      }
    });
    setInfo(await readDevInfo(d));
    setStep('calib');
  };

  const useLiveFor = (which: 'empty' | 'full') =>
    run(async () => {
      const m = await measureNow(dev.current!);
      (which === 'empty' ? setDEmpty : setDFull)(String(Math.round(m.distance_mm)));
    });

  const calib = { d_empty_mm: Number(dEmpty), d_full_mm: Number(dFull) };

  const saveCalib = () =>
    run(async () => {
      await setCalibration(dev.current!, calib);
      setStep('wifi');
      setNetworks(dedupeNetworks(await dev.current!.scanWifi()));
    });

  const rescan = () => run(async () => setNetworks(dedupeNetworks(await dev.current!.scanWifi())));

  const bind = () =>
    run(async () => {
      setStep('binding');
      try {
        await bindDevice({ dev: dev.current!, api, apiBase: API_URL, ssid, password, onPhase: setPhase });
      } catch (err) {
        // Wi-Fi errado: volta para a escolha da rede na mesma sessão BLE.
        const code = (err as { code?: string }).code;
        if (code === 'WIFI_AUTH_FAIL' || code === 'WIFI_NOT_FOUND' || code === 'WIFI_FAILED') setStep('wifi');
        else setStep('name');
        throw err;
      }
      setBound(true);
      // O firmware encerra o BLE sozinho depois do CLOUD_BOUND.
      dev.current?.disconnect();
      await finishOnServer(api, info!.device_id, { name, calibration: calib });
      await qc.invalidateQueries({ queryKey: ['devices'] });
      setStep('done');
    });

  const selected = networks.find((n) => n.ssid === ssid);
  const needsPassword = !selected || selected.auth !== 0;

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}

      {step === 'intro' && (
        <>
          <Title>Coloque o monitor em pareamento</Title>
          <Card style={{ gap: space.sm }}>
            <P>1. Ligue o monitor na tomada.</P>
            <P>2. Segure o botão por 3 segundos até o LED piscar rápido.</P>
            <P>3. Fique perto dele com o Bluetooth do celular ligado.</P>
          </Card>
          <Button
            title="Ler QR code da etiqueta"
            onPress={async () => {
              const p = camPerm?.granted ? camPerm : await requestCamPerm();
              if (p.granted) {
                scanned.current = false;
                setStep('qr');
              } else setError('Sem acesso à câmera. Digite o código da etiqueta.');
            }}
          />
          <Field
            label="Ou digite o código da etiqueta (PoP)"
            value={pop}
            onChangeText={setPop}
            autoCapitalize="none"
            autoCorrect={false}
          />
          <Button title="Procurar monitor" variant="secondary" onPress={search} disabled={pop.trim().length < 4} loading={busy} />
        </>
      )}

      {step === 'qr' && (
        <>
          <P>Aponte para o QR code da etiqueta do monitor.</P>
          <View style={{ height: 320, borderRadius: 12, overflow: 'hidden' }}>
            <CameraView
              style={{ flex: 1 }}
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={({ data }) => {
                if (scanned.current) return;
                scanned.current = true;
                try {
                  const l = parseLabelQr(data);
                  setPop(l.pop);
                  setLabelName(l.name);
                  setStep('intro');
                  setError(null);
                } catch (err) {
                  setError(errorMessage(err));
                  setTimeout(() => (scanned.current = false), 1500);
                }
              }}
            />
          </View>
          <Button title="Cancelar" variant="secondary" onPress={() => setStep('intro')} />
        </>
      )}

      {step === 'search' && (
        <>
          <Title>Monitores por perto</Title>
          {busy && <ActivityIndicator color={colors.primary} />}
          {found.map((n) => (
            <Pressable key={n} onPress={() => run(() => connect(n))} accessibilityRole="button">
              <Card>
                <Text style={{ fontSize: 17 }}>{n}</Text>
              </Card>
            </Pressable>
          ))}
          <Button title="Procurar de novo" variant="secondary" onPress={search} disabled={busy} />
          <Button title="Voltar" variant="secondary" onPress={() => setStep('intro')} disabled={busy} />
        </>
      )}

      {step === 'calib' && (
        <>
          <Title>Medidas da caixa</Title>
          {info?.claimed && <Banner tone="info">Este monitor já estava vinculado. Ao continuar, ele passa para a sua conta.</Banner>}
          <P muted>
            Distâncias da face do sensor até a água. Use a régua/trena ou, se a caixa estiver vazia ou cheia agora, a leitura do próprio sensor.
          </P>
          <Field label="Caixa vazia — até o fundo (mm)" value={dEmpty} onChangeText={setDEmpty} keyboardType="number-pad" />
          <Button title="Usar leitura atual como “vazia”" variant="secondary" onPress={() => useLiveFor('empty')} disabled={busy} />
          <Field
            label="Caixa cheia — até o nível máximo (mm)"
            value={dFull}
            onChangeText={setDFull}
            keyboardType="number-pad"
            hint="O nível máximo é onde a boia fecha (ou o ladrão). O sensor não mede a menos de 30 mm."
          />
          <Button title="Usar leitura atual como “cheia”" variant="secondary" onPress={() => useLiveFor('full')} disabled={busy} />
          {validateCalibration(calib) && (
            <P muted>
              Altura útil: {formatMm(calib.d_empty_mm - calib.d_full_mm)}
            </P>
          )}
          <Button title="Continuar" onPress={saveCalib} loading={busy} disabled={!validateCalibration(calib)} />
        </>
      )}

      {step === 'wifi' && (
        <>
          <Title>Wi-Fi da casa</Title>
          <P muted>Redes que o monitor encontrou (só 2,4 GHz).</P>
          {networks.map((n) => (
            <Pressable key={n.ssid} onPress={() => setSsid(n.ssid)} accessibilityRole="radio" accessibilityState={{ checked: n.ssid === ssid }}>
              <Card style={n.ssid === ssid ? { borderColor: colors.primary, borderWidth: 2 } : undefined}>
                <Text style={{ fontSize: 16 }}>
                  {n.ssid} {n.auth === 0 ? '(aberta)' : ''}
                </Text>
              </Card>
            </Pressable>
          ))}
          <Button title="Buscar redes de novo" variant="secondary" onPress={rescan} disabled={busy} />
          <Field label="Nome da rede (se não aparecer acima)" value={ssid} onChangeText={setSsid} autoCapitalize="none" autoCorrect={false} />
          {needsPassword && <Field label="Senha do Wi-Fi" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" />}
          <Button title="Continuar" onPress={() => setStep('name')} disabled={!ssid || (needsPassword && password.length < 8)} />
        </>
      )}

      {step === 'name' && (
        <>
          <Title>Nome do monitor</Title>
          <Field label="Nome" value={name} onChangeText={setName} maxLength={60} />
          <Button title="Concluir" onPress={bind} loading={busy} disabled={!name.trim()} />
          <Button title="Trocar Wi-Fi" variant="secondary" onPress={() => setStep('wifi')} disabled={busy} />
        </>
      )}

      {step === 'binding' && (
        <Card style={{ alignItems: 'center', gap: space.md }}>
          <ActivityIndicator color={colors.primary} />
          <P>{phase ? PHASE_LABEL[phase] : 'Aguarde…'}</P>
        </Card>
      )}

      {step === 'done' && (
        <>
          <Title>Tudo pronto!</Title>
          <P>O monitor vai reiniciar e enviar a primeira leitura em instantes.</P>
          <Button title="Ver minhas caixas" onPress={() => router.dismissTo('/')} />
        </>
      )}
    </Screen>
  );
}
