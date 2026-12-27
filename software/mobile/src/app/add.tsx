/**
 * Assistente de pareamento (docs/ble_protocol.md, seção 4).
 * Etapas: código da etiqueta -> busca BLE -> conexão (Security 2) ->
 * medidas -> Wi-Fi -> nome -> vínculo -> medidas no servidor -> pronto.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCameraPermissions } from 'expo-camera';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text } from 'react-native';

import { needsPassword, QrScanner, WifiPicker, wifiReady } from '@/components/pairing';
import { TankDiagram } from '@/components/TankDiagram';
import { colors, space } from '@/components/theme';
import { Banner, Button, Card, Field, P, Screen, Title } from '@/components/ui';
import { API_URL } from '@/lib/env';
import { formatCm, mmToCmText, parseCmToMm } from '@/lib/format';
import { connectDevice, ensureBlePermissions, nothingFoundMessage, searchDevices } from '@/lib/onboarding/espPort';
import {
  bindDevice,
  dedupeNetworks,
  measureNow,
  readDevInfo,
  setCalibration,
  validateCalibration,
  type BindPhase,
  type DevInfo,
  type ProvDevice,
  type WifiNetwork,
} from '@/lib/onboarding/flow';
import { pendingSetupQueryKey, savePendingSetup, syncPendingSetup, type PendingSetup } from '@/lib/pendingSetup';
import { errorMessage, useSession } from '@/lib/session';

type Step = 'intro' | 'qr' | 'search' | 'calib' | 'wifi' | 'name' | 'binding' | 'unsaved' | 'done';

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
  // Ref, não estado: o callback de desconexão é criado uma vez e precisa ver o valor atual.
  const bound = useRef(false);
  const binding = useRef(false);

  const [camPerm, requestCamPerm] = useCameraPermissions();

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
      else if (names.length === 0) setError(nothingFoundMessage());
    });

  const connect = async (deviceName: string) => {
    const d = await connectDevice(deviceName, pop.trim());
    dev.current = d;
    d.onDisconnected(() => {
      dev.current = null;
      // Durante o vínculo quem decide é o bind(): o monitor pode ter concluído.
      if (!bound.current && !binding.current) {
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
      (which === 'empty' ? setDEmpty : setDFull)(mmToCmText(m.distance_mm));
    });

  const calib = { d_empty_mm: parseCmToMm(dEmpty), d_full_mm: parseCmToMm(dFull) };

  const saveCalib = () =>
    run(async () => {
      await setCalibration(dev.current!, calib);
      setStep('wifi');
      setNetworks(dedupeNetworks(await dev.current!.scanWifi()));
    });

  const rescan = () => run(async () => setNetworks(dedupeNetworks(await dev.current!.scanWifi())));

  /** true se o monitor não estava nesta conta e agora está. */
  const appearedInAccount = async (deviceId: string, wasMine: boolean) => {
    if (wasMine) return false; // já aparecia antes: não prova nada
    for (let i = 0; i < 10; i++) {
      if (await isMine(deviceId, false)) return true;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  };
  /** `ifUnknown`: resposta quando não dá para perguntar (sem rede, servidor fora). */
  const isMine = (deviceId: string, ifUnknown: boolean) =>
    api.getDevice(deviceId).then(
      () => true,
      (err: { status?: number }) => (err.status === 404 ? false : ifUnknown),
    );

  const bind = () =>
    run(async () => {
      setStep('binding');
      const deviceId = info!.device_id;
      binding.current = true;
      try {
        const wasMine = await isMine(deviceId, true);
        await bindDevice({
          dev: dev.current!,
          api,
          apiBase: API_URL,
          ssid,
          // Rede aberta: ignora uma senha digitada antes para outra rede.
          password: needsPassword(networks, ssid) ? password : '',
          onPhase: setPhase,
          isBoundOnServer: () => appearedInAccount(deviceId, wasMine),
        });
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (!dev.current) setStep('intro'); // a conexão BLE caiu: recomeça
        // Wi-Fi errado: volta para a escolha da rede na mesma sessão BLE.
        else if (code === 'WIFI_AUTH_FAIL' || code === 'WIFI_NOT_FOUND' || code === 'WIFI_FAILED') setStep('wifi');
        else setStep('name');
        throw err;
      } finally {
        binding.current = false;
      }
      bound.current = true;
      // O firmware encerra o BLE sozinho depois do CLOUD_BOUND.
      dev.current?.disconnect();
      const setup: PendingSetup = { name, calibration: calib };
      await savePendingSetup(deviceId, setup);
      await saveOnServer(setup);
    });

  /** Grava nome e medidas; se falhar, mostra que falta e deixa tentar de novo. */
  const saveOnServer = async (setup: PendingSetup) => {
    try {
      await syncPendingSetup(api, info!.device_id, setup);
      setStep('done');
    } catch (err) {
      setStep('unsaved');
      throw err;
    } finally {
      await qc.invalidateQueries({ queryKey: pendingSetupQueryKey(info!.device_id) });
      await qc.invalidateQueries({ queryKey: ['devices'] });
    }
  };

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
        <QrScanner
          onLabel={(l) => {
            setPop(l.pop);
            setLabelName(l.name);
            setStep('intro');
            setError(null);
          }}
          onError={setError}
          onCancel={() => setStep('intro')}
        />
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
          {info?.claimed && <Banner tone="info">Este monitor já está vinculado a uma conta. Se for a sua, pode continuar. Se for de outra pessoa, ela precisa removê-lo no app dela antes.</Banner>}
          <P muted>
            Meça as duas distâncias do desenho, sempre a partir da face do sensor. Use uma trena ou, se a caixa estiver vazia ou cheia agora, a leitura do próprio sensor.
          </P>
          <TankDiagram emptyMm={calib.d_empty_mm} fullMm={calib.d_full_mm} />
          <Field label="Caixa vazia — até o fundo (cm)" value={dEmpty} onChangeText={setDEmpty} keyboardType="decimal-pad" />
          <Button title="Usar leitura atual como “vazia”" variant="secondary" onPress={() => useLiveFor('empty')} disabled={busy} />
          <Field
            label="Caixa cheia — até o nível máximo (cm)"
            value={dFull}
            onChangeText={setDFull}
            keyboardType="decimal-pad"
            hint="O nível máximo é onde a boia fecha (ou o ladrão). Precisa ser de 5 cm ou mais."
          />
          <Button title="Usar leitura atual como “cheia”" variant="secondary" onPress={() => useLiveFor('full')} disabled={busy} />
          {validateCalibration(calib) && (
            <P muted>
              Altura útil: {formatCm(calib.d_empty_mm - calib.d_full_mm)}
            </P>
          )}
          <Button title="Continuar" onPress={saveCalib} loading={busy} disabled={!validateCalibration(calib)} />
        </>
      )}

      {step === 'wifi' && (
        <>
          <Title>Wi-Fi da casa</Title>
          <WifiPicker
            networks={networks}
            ssid={ssid}
            onSsid={setSsid}
            password={password}
            onPassword={setPassword}
            onRescan={rescan}
            busy={busy}
          />
          <Button title="Continuar" onPress={() => setStep('name')} disabled={!wifiReady(networks, ssid, password)} />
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

      {step === 'unsaved' && (
        <>
          <Title>Falta salvar as medidas</Title>
          <P>
            O monitor já está na sua conta, mas as medidas da caixa não chegaram ao servidor. Até elas serem salvas, a
            porcentagem e os alertas podem estar errados.
          </P>
          <Button title="Tentar de novo" onPress={() => run(() => saveOnServer({ name, calibration: calib }))} loading={busy} />
          <Button title="Salvar depois" variant="secondary" onPress={() => router.dismissTo('/')} disabled={busy} />
          <P muted>Se deixar para depois, o app mostra um aviso no monitor até as medidas serem salvas.</P>
        </>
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
