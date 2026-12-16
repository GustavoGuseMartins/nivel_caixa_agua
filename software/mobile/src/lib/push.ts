/**
 * Push via FCM (@react-native-firebase/messaging). Só existe no build com
 * os arquivos do Firebase (ver app.config.ts); sem eles tudo aqui vira no-op.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';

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

let registeredToken: string | null = null;
let unsubscribeRefresh: (() => void) | null = null;

/** Pede permissão, obtém o token FCM e registra no backend. Nunca lança. */
export async function registerForPush(api: ApiClient): Promise<'registered' | 'denied' | 'unavailable'> {
  const m = loadMessaging();
  if (!m) return 'unavailable';
  try {
    const messaging = m.getMessaging();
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
