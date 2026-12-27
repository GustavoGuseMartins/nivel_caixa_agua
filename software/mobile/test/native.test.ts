/**
 * Pontos em que o app depende do sistema: permissões do Android, erros da busca
 * BLE e notificações. Os módulos nativos são simulados.
 */
import { PermissionsAndroid, Platform } from 'react-native';

const mockSearch = jest.fn();
jest.mock('@orbital-systems/react-native-esp-idf-provisioning', () => ({
  ESP_BLUETOOTH_DISABLED_ERROR: 'E_BLUETOOTH_DISABLED',
  ESPBluetoothState: { poweredOff: 'poweredOff', unauthorized: 'unauthorized' },
  ESPDevice: class {},
  ESPProvisionManager: { searchESPDevices: (...a: unknown[]) => mockSearch(...a), getBluetoothState: async () => 'poweredOn' },
  ESPSecurity: { secure2: 2 },
  ESPTransport: { ble: 'ble' },
}));

const mockChannel = jest.fn(async (..._a: unknown[]) => null);
jest.mock('expo-notifications', () => ({
  AndroidImportance: { HIGH: 4 },
  setNotificationChannelAsync: (...a: unknown[]) => mockChannel(...a),
}));
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: { firebase: true } } } }));
jest.mock('@react-native-firebase/messaging', () => ({
  AuthorizationStatus: { AUTHORIZED: 1, PROVISIONAL: 2 },
  getMessaging: () => ({}),
  requestPermission: async () => 1, // no Android é sempre "autorizado"
  getToken: async () => 'fcm-token',
  onTokenRefresh: () => () => undefined,
}));

import { ensureBlePermissions, nothingFoundMessage, searchDevices } from '@/lib/onboarding/espPort';
import { registerForPush } from '@/lib/push';

const android = (version: number) => {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
};

afterEach(() => jest.restoreAllMocks());

describe('busca do monitor', () => {
  it('Android 12+ pede só Bluetooth; até o 11, localização', async () => {
    const ask = jest
      .spyOn(PermissionsAndroid, 'requestMultiple')
      .mockImplementation(async (ps) => Object.fromEntries(ps.map((p) => [p, 'granted'])) as never);
    android(34);
    await ensureBlePermissions();
    expect(ask.mock.calls[0]![0]).toEqual(['android.permission.BLUETOOTH_SCAN', 'android.permission.BLUETOOTH_CONNECT']);
    android(30);
    await ensureBlePermissions();
    expect(ask.mock.calls[1]![0]).toEqual(['android.permission.ACCESS_FINE_LOCATION']);
    expect(nothingFoundMessage()).toContain('localização');
  });

  it('só "não achou" vira lista vazia; os outros erros aparecem', async () => {
    mockSearch.mockRejectedValueOnce(new Error('No bluetooth device found with given prefix'));
    await expect(searchDevices()).resolves.toEqual([]);
    mockSearch.mockRejectedValueOnce(new Error('Missing one of the following permissions: BLUETOOTH_SCAN, ACCESS_FINE_LOCATION'));
    await expect(searchDevices()).rejects.toMatchObject({ name: 'PermissionDeniedError' });
    mockSearch.mockRejectedValueOnce(new Error('Scan could not be started.'));
    await expect(searchDevices()).rejects.toMatchObject({ name: 'SearchFailedError' });
    mockSearch.mockRejectedValueOnce(Object.assign(new Error('off'), { code: 'E_BLUETOOTH_DISABLED' }));
    await expect(searchDevices()).rejects.toMatchObject({ name: 'BluetoothOffError' });
  });
});

describe('notificações no Android 13+', () => {
  const api = () => ({ registerPushToken: jest.fn(async () => undefined) });

  it('cria o canal do backend, pede a permissão e registra o token', async () => {
    android(34);
    const ask = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
    const a = api();
    await expect(registerForPush(a as never)).resolves.toBe('registered');
    expect(mockChannel).toHaveBeenCalledWith('alerts', expect.objectContaining({ importance: 4 }));
    expect(ask).toHaveBeenCalledWith('android.permission.POST_NOTIFICATIONS');
    expect(a.registerPushToken).toHaveBeenCalledWith('fcm-token', 'android');
  });

  it('permissão negada não registra o token', async () => {
    android(34);
    jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('denied');
    const a = api();
    await expect(registerForPush(a as never)).resolves.toBe('denied');
    expect(a.registerPushToken).not.toHaveBeenCalled();
  });
});
