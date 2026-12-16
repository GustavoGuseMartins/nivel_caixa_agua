/**
 * Peças comuns ao pareamento (/add) e à troca de Wi-Fi (/device/[id]/wifi).
 */
import { CameraView } from 'expo-camera';
import { useRef } from 'react';
import { Pressable, Text, View } from 'react-native';

import { colors } from './theme';
import { Button, Card, Field, P } from './ui';
import { parseLabelQr, type LabelInfo, type WifiNetwork } from '@/lib/onboarding/flow';
import { errorMessage } from '@/lib/session';

export function QrScanner({
  onLabel,
  onError,
  onCancel,
}: {
  onLabel: (l: LabelInfo) => void;
  onError: (msg: string) => void;
  onCancel: () => void;
}) {
  const scanned = useRef(false);
  return (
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
              onLabel(parseLabelQr(data));
            } catch (err) {
              onError(errorMessage(err));
              setTimeout(() => (scanned.current = false), 1500);
            }
          }}
        />
      </View>
      <Button title="Cancelar" variant="secondary" onPress={onCancel} />
    </>
  );
}

/** Rede aberta não pede senha; rede digitada à mão (fora da lista) pede. */
export function needsPassword(networks: WifiNetwork[], ssid: string): boolean {
  const selected = networks.find((n) => n.ssid === ssid);
  return !selected || selected.auth !== 0;
}

/** Senha WPA2 tem de 8 a 63 caracteres. */
export function wifiReady(networks: WifiNetwork[], ssid: string, password: string): boolean {
  return ssid.length > 0 && (!needsPassword(networks, ssid) || password.length >= 8);
}

export function WifiPicker({
  networks,
  ssid,
  onSsid,
  password,
  onPassword,
  onRescan,
  busy,
}: {
  networks: WifiNetwork[];
  ssid: string;
  onSsid: (s: string) => void;
  password: string;
  onPassword: (s: string) => void;
  onRescan: () => void;
  busy: boolean;
}) {
  return (
    <>
      <P muted>Redes que o monitor encontrou (só 2,4 GHz).</P>
      {networks.map((n) => (
        <Pressable key={n.ssid} onPress={() => onSsid(n.ssid)} accessibilityRole="radio" accessibilityState={{ checked: n.ssid === ssid }}>
          <Card style={n.ssid === ssid ? { borderColor: colors.primary, borderWidth: 2 } : undefined}>
            <Text style={{ fontSize: 16 }}>
              {n.ssid} {n.auth === 0 ? '(aberta)' : ''}
            </Text>
          </Card>
        </Pressable>
      ))}
      <Button title="Buscar redes de novo" variant="secondary" onPress={onRescan} disabled={busy} />
      <Field label="Nome da rede (se não aparecer acima)" value={ssid} onChangeText={onSsid} autoCapitalize="none" autoCorrect={false} />
      {needsPassword(networks, ssid) && (
        <Field label="Senha do Wi-Fi" value={password} onChangeText={onPassword} secureTextEntry autoCapitalize="none" />
      )}
    </>
  );
}
