/**
 * Nome e medidas que o usuário informou no pareamento e que o servidor ainda
 * não confirmou. Sem elas ele calcula a porcentagem com as medidas padrão, que
 * não são as desta caixa. Ficam gravadas no celular para que uma queda de
 * internet, ou fechar o app logo após o vínculo, não as perca em silêncio.
 */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';

import type { ApiClient } from './api/client';
import { finishOnServer, type Calibration } from './onboarding/flow';

export interface PendingSetup {
  name: string;
  calibration: Calibration;
}

const key = (deviceId: string) => `nivel.setup.${deviceId}`;
export const pendingSetupQueryKey = (deviceId: string) => ['pendingSetup', deviceId] as const;

export async function loadPendingSetup(deviceId: string): Promise<PendingSetup | null> {
  try {
    const raw = await SecureStore.getItemAsync(key(deviceId));
    return raw ? (JSON.parse(raw) as PendingSetup) : null;
  } catch {
    return null;
  }
}

export const savePendingSetup = (deviceId: string, s: PendingSetup) => SecureStore.setItemAsync(key(deviceId), JSON.stringify(s));
export const clearPendingSetup = (deviceId: string) => SecureStore.deleteItemAsync(key(deviceId));

/** Envia ao servidor e só então esquece a cópia local. */
export async function syncPendingSetup(
  api: Parameters<typeof finishOnServer>[0],
  deviceId: string,
  setup: PendingSetup,
  opts?: Parameters<typeof finishOnServer>[3],
): Promise<void> {
  await finishOnServer(api, deviceId, setup, opts);
  await clearPendingSetup(deviceId);
}

export function usePendingSetup(api: ApiClient, deviceId: string) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: pendingSetupQueryKey(deviceId), queryFn: () => loadPendingSetup(deviceId), staleTime: 0 });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: pendingSetupQueryKey(deviceId) }),
      qc.invalidateQueries({ queryKey: ['devices'] }),
      qc.invalidateQueries({ queryKey: ['device', deviceId] }),
      qc.invalidateQueries({ queryKey: ['config', deviceId] }),
    ]);
  return {
    pending: q.data ?? null,
    sync: async () => {
      if (!q.data) return;
      await syncPendingSetup(api, deviceId, q.data, { attempts: 2 });
      await refresh();
    },
    discard: async () => {
      await clearPendingSetup(deviceId);
      await refresh();
    },
  };
}
