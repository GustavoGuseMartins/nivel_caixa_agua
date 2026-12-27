/**
 * Push via FCM (@react-native-firebase/messaging). Só existe no build com
 * os arquivos do Firebase (ver app.config.ts); sem eles tudo aqui vira no-op.
 */
import Constants from 'expo-constants';
import { PermissionsAndroid, Platform } from 'react-native';

import type { ApiClient } from './api/client';

type Messaging = typeof import('@react-native-firebase/messaging');

function loadMessaging(): Messaging | null {
  if (!Constants.expoConfig?.extra?.firebase) return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-firebase/messaging') as Messaging;
  } catch {
    return null;
  }
}

/** Mesmo id que o backend usa em `android.notification.channelId`. */
const ALERTS_CHANNEL = 'alerts';

/**
 * Android: cria o canal dos alertas (com som e destaque) e, do 13 em diante,
 * pede a permissão. O requestPermission do Firebase só pede no iOS; no Android
 * ele responde "autorizado" mesmo sem a permissão.
 */
async function prepareAndroid(): Promise<boolean> {
  // Carregado só aqui: no iOS o módulo nativo fica fora do build (package.json).
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const n = require('expo-notifications') as typeof import('expo-notifications');
  await n.setNotificationChannelAsync(ALERTS_CHANNEL, {
    name: 'Alertas do nível',
    importance: n.AndroidImportance.HIGH,
  });
  if (Number(Platform.Version) < 33) return true;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

let registeredToken: string | null = null;
let unsubscribeRefresh: (() => void) | null = null;

/** Pede permissão, obtém o token FCM e registra no backend. Nunca lança. */
export async function registerForPush(api: ApiClient): Promise<'registered' | 'denied' | 'unavailable'> {
  const m = loadMessaging();
  if (!m) return 'unavailable';
  try {
    const messaging = m.getMessaging();
    if (Platform.OS === 'android' && !(await prepareAndroid())) return 'denied';
    const status = await m.requestPermission(messaging);
    if (status !== m.AuthorizationStatus.AUTHORIZED && status !== m.AuthorizationStatus.PROVISIONAL) return 'denied';
    const platform = Platform.OS === 'ios' ? 'ios' : 'android';
    const token = await m.getToken(messaging);
    await api.registerPushToken(token, platform);
    registeredToken = token;
    unsubscribeRefresh?.();
    unsubscribeRefresh = m.onTokenRefresh(messaging, (t) => {
      registeredToken = t;
      void api.registerPushToken(t, platform).catch(() => undefined);
    });
    return 'registered';
  } catch {
    return 'unavailable';
  }
}

/** No logout: o aparelho deixa de receber alertas desta conta. */
export async function unregisterPush(api: ApiClient): Promise<void> {
  unsubscribeRefresh?.();
  unsubscribeRefresh = null;
  if (registeredToken) await api.deletePushToken(registeredToken).catch(() => undefined);
  registeredToken = null;
}

/** Mensagem recebida com o app aberto: o chamador atualiza a tela. */
export function onForegroundAlert(cb: (deviceId: string | undefined) => void): () => void {
  const m = loadMessaging();
  if (!m) return () => undefined;
  try {
    return m.onMessage(m.getMessaging(), (msg) => cb(msg.data?.device_id as string | undefined));
  } catch {
    return () => undefined;
  }
}
