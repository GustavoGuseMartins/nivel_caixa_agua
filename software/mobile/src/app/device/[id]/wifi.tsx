/**
 * Troca do Wi-Fi de um monitor já vinculado (roteador ou senha novos).
 *
 * O monitor aceita a conexão BLE em dois casos (docs/ble_protocol.md):
 *  - pareamento pelo botão (3 s);
 *  - modo de recuperação, que ele abre sozinho por 10 min depois de 30 min
 *    sem Wi-Fi (e de novo a cada hora enquanto não conectar).
 * Nos dois, o vínculo com a conta continua: só o Wi-Fi muda. Se a rede nova não
 * funcionar, o monitor volta sozinho para a anterior.
 */
import { useQueryClient } from '@tanstack/react-query';
import { useCameraPermissions } from 'expo-camera';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';

import { needsPassword, QrScanner, WifiPicker, wifiReady } from '@/components/pairing';
import { colors, space } from '@/components/theme';
import { Banner, Button, Card, Field, P, Screen, Title } from '@/components/ui';
import { connectDevice, ensureBlePermissions, nothingFoundMessage, searchDevices } from '@/lib/onboarding/espPort';
import { changeWifi, dedupeNetworks, type ProvDevice, type WifiNetwork } from '@/lib/onboarding/flow';
import { errorMessage } from '@/lib/session';

type Step = 'intro' | 'qr' | 'wifi' | 'working' | 'done';
type Session = ProvDevice & { onDisconnected(cb: () => void): () => void };

export default function ChangeWifi() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const qc = useQueryClient();
  const [step, setStep] = useState<Step>('intro');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pop, setPop] = useState('');
  const [labelName, setLabelName] = useState<string | undefined>();
  const [networks, setNetworks] = useState<WifiNetwork[]>([]);
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [camPerm, requestCamPerm] = useCameraPermissions();
  const dev = useRef<Session | null>(null);
  const finished = useRef(false);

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

  const connect = () =>
    run(async () => {
      await ensureBlePermissions();
      const names = await searchDevices();
      // Pela etiqueta sabemos o nome; sem ela, só dá para escolher se houver um único monitor por perto.
      const target = labelName ?? (names.length === 1 ? names[0] : undefined);
      if (names.length === 0) throw new Error(nothingFoundMessage());
      if (!target || !names.includes(target)) {
        throw new Error(
          names.length > 1 && !labelName
            ? 'Há mais de um monitor por perto. Leia o QR code da etiqueta para escolher o certo.'
            : 'Há outro monitor em pareamento por perto, mas não o desta etiqueta. Segure o botão do monitor certo por 3 s.',
        );
      }
      const d = await connectDevice(target, pop.trim());
      dev.current = d;
      d.onDisconnected(() => {
        if (finished.current) return;
        dev.current = null;
        setError('A conexão com o monitor caiu. Aproxime o celular e tente de novo.');
        setStep('intro');
      });
      setNetworks(dedupeNetworks(await d.scanWifi()));
      setStep('wifi');
    });

  const rescan = () => run(async () => setNetworks(dedupeNetworks(await dev.current!.scanWifi())));

  const apply = () =>
    run(async () => {
      setStep('working');
      try {
        await changeWifi({ dev: dev.current!, deviceId: id, ssid, password: needsPassword(networks, ssid) ? password : '' });
      } catch (err) {
        const code = (err as { code?: string }).code;
        setStep(!dev.current || code === 'WRONG_DEVICE' || code === 'NOT_LINKED' ? 'intro' : 'wifi');
        throw err;
      }
      finished.current = true;
      dev.current?.disconnect(); // o firmware também encerra o BLE e reinicia
      await qc.invalidateQueries({ queryKey: ['device', id] });
      setStep('done');
    });

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}

      {step === 'intro' && (
        <>
          <Title>Trocar o Wi-Fi do monitor</Title>
          <Card style={{ gap: space.sm }}>
            <P>1. Fique perto do monitor com o Bluetooth ligado.</P>
            <P>2. Segure o botão dele por 3 segundos até o LED piscar rápido.</P>
            <P muted>
              Se o monitor estiver sem Wi-Fi há mais de meia hora, ele também abre o Bluetooth sozinho por alguns minutos a
              cada hora.
            </P>
          </Card>
          <Button
            title="Ler QR code da etiqueta"
            onPress={async () => {
              const p = camPerm?.granted ? camPerm : await requestCamPerm();
              if (p.granted) setStep('qr');
              else setError('Sem acesso à câmera. Digite o código da etiqueta.');
            }}
          />
          <Field label="Ou digite o código da etiqueta (PoP)" value={pop} onChangeText={setPop} autoCapitalize="none" autoCorrect={false} />
          <Button title="Conectar ao monitor" variant="secondary" onPress={connect} disabled={pop.trim().length < 4} loading={busy} />
        </>
      )}

      {step === 'qr' && (
        <QrScanner
          onLabel={(l) => {
            setPop(l.pop);
            setLabelName(l.name);
            setError(null);
            setStep('intro');
          }}
          onError={setError}
          onCancel={() => setStep('intro')}
        />
      )}

      {step === 'wifi' && (
        <>
          <Title>Nova rede</Title>
          <P muted>Se a rede nova não funcionar, o monitor volta para a anterior alguns minutos depois de você sair desta tela.</P>
          <WifiPicker
            networks={networks}
            ssid={ssid}
            onSsid={setSsid}
            password={password}
            onPassword={setPassword}
            onRescan={rescan}
            busy={busy}
          />
          <Button title="Conectar" onPress={apply} loading={busy} disabled={!wifiReady(networks, ssid, password)} />
        </>
      )}

      {step === 'working' && (
        <Card style={{ alignItems: 'center', gap: space.md }}>
          <ActivityIndicator color={colors.primary} />
          <P>Conectando o monitor à nova rede…</P>
        </Card>
      )}

      {step === 'done' && (
        <>
          <Title>Wi-Fi trocado</Title>
          <P>O monitor vai reiniciar e voltar a enviar leituras em instantes.</P>
          <Button title="Voltar ao monitor" onPress={() => router.back()} />
        </>
      )}
    </Screen>
  );
}
