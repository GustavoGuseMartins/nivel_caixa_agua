/**
 * Porta BLE real: bibliotecas oficiais da Espressif (Android/iOS) via
 * @orbital-systems/react-native-esp-idf-provisioning, Security 2.
 */
import { PermissionsAndroid, Platform } from 'react-native';
import {
  ESP_BLUETOOTH_DISABLED_ERROR,
  ESPBluetoothState,
  ESPDevice,
  ESPProvisionManager,
  ESPSecurity,
  ESPTransport,
} from '@orbital-systems/react-native-esp-idf-provisioning';

import { DEVICE_NAME_PREFIX, SRP_USERNAME, type ProvDevice, type WifiNetwork } from './flow';

export class BluetoothOffError extends Error {
  constructor() {
    super('Ligue o Bluetooth do celular para continuar.');
    this.name = 'BluetoothOffError';
  }
}

export class PermissionDeniedError extends Error {
  constructor() {
    super('Sem permissão de Bluetooth. Libere nas configurações do celular.');
    this.name = 'PermissionDeniedError';
  }
}

export class PopRejectedError extends Error {
  constructor() {
    super('Não foi possível autenticar com o monitor. Confira o código da etiqueta e se o LED está piscando rápido.');
    this.name = 'PopRejectedError';
  }
}

export async function ensureBlePermissions(): Promise<void> {
  if (Platform.OS === 'android') {
    const perms =
      Number(Platform.Version) >= 31
        ? [PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN, PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT]
        : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
    const res = await PermissionsAndroid.requestMultiple(perms);
    if (perms.some((p) => res[p] !== PermissionsAndroid.RESULTS.GRANTED)) throw new PermissionDeniedError();
  }
  const state = await ESPProvisionManager.getBluetoothState();
  if (state === ESPBluetoothState.poweredOff) throw new BluetoothOffError();
  if (state === ESPBluetoothState.unauthorized) throw new PermissionDeniedError();
}

/** Monitores em modo de pareamento por perto (nome NIVEL-XXXX). */
export async function searchDevices(): Promise<string[]> {
  try {
    const list = await ESPProvisionManager.searchESPDevices(DEVICE_NAME_PREFIX, ESPTransport.ble, ESPSecurity.secure2);
    return [...new Set(list.map((d) => d.name))].sort();
  } catch (err) {
    if ((err as { code?: string }).code === ESP_BLUETOOTH_DISABLED_ERROR) throw new BluetoothOffError();
    // A lib rejeita quando não acha nada.
    return [];
  }
}

class EspProvDevice implements ProvDevice {
  constructor(private readonly dev: ESPDevice) {}

  get name() {
    return this.dev.name;
  }

  async request(endpoint: string, body: object): Promise<unknown> {
    const text = await this.dev.sendData(endpoint, JSON.stringify(body));
    try {
      return JSON.parse(text);
    } catch {
      return undefined;
    }
  }

  async scanWifi(): Promise<WifiNetwork[]> {
    const list = await this.dev.scanWifiList();
    return list.map((n) => ({ ssid: n.ssid, rssi: n.rssi, auth: Number(n.auth) }));
  }

  async provision(ssid: string, password: string): Promise<void> {
    await this.dev.provision(ssid, password);
  }

  disconnect(): void {
    this.dev.disconnect();
  }

  onDisconnected(cb: () => void): () => void {
    return this.dev.onDisconnected(cb);
  }
}

export async function connectDevice(name: string, pop: string): Promise<ProvDevice & { onDisconnected(cb: () => void): () => void }> {
  const dev = new ESPDevice({ name, transport: ESPTransport.ble, security: ESPSecurity.secure2 });
  try {
    await dev.connect(pop, null, SRP_USERNAME);
  } catch {
    // Falha no handshake SRP = PoP errado (ou o aparelho saiu do pareamento).
    throw new PopRejectedError();
  }
  return new EspProvDevice(dev);
}
