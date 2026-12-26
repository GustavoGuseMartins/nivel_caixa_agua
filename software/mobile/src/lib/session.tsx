/** Sessão do usuário e cliente da API compartilhados pelo app. */
import { QueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { ApiClient } from './api/client';
import { API_URL } from './env';
import { registerForPush, unregisterPush } from './push';
import { SecureTokenStore } from './secureTokenStore';

type Status = 'loading' | 'signedOut' | 'signedIn';

interface SessionValue {
  api: ApiClient;
  status: Status;
  signIn(email: string, password: string): Promise<void>;
  signUp(name: string, email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
}

const SessionContext = createContext<SessionValue | null>(null);

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, err) => (err as { status?: number }).status === undefined && count < 2,
    },
  },
});

export function SessionProvider({ children, api: injected }: { children: ReactNode; api?: ApiClient }) {
  const [status, setStatus] = useState<Status>('loading');

  const api = useMemo(
    () =>
      injected ??
      new ApiClient(API_URL, new SecureTokenStore(), {
        onSessionLost: () => {
          queryClient.clear();
          setStatus('signedOut');
        },
      }),
    [injected],
  );

  useEffect(() => {
    void api.hasSession().then((ok) => setStatus(ok ? 'signedIn' : 'signedOut'));
  }, [api]);

  useEffect(() => {
    if (status === 'signedIn') void registerForPush(api);
  }, [status, api]);

  const signIn = useCallback(
    async (email: string, password: string) => {
      await api.login(email.trim(), password);
      setStatus('signedIn');
    },
    [api],
  );

  const signUp = useCallback(
    async (name: string, email: string, password: string) => {
      await api.register(name.trim(), email.trim(), password);
      setStatus('signedIn');
    },
    [api],
  );

  const signOut = useCallback(async () => {
    await unregisterPush(api);
    await api.logout();
    queryClient.clear();
    setStatus('signedOut');
  }, [api]);

  const value = useMemo(() => ({ api, status, signIn, signUp, signOut }), [api, status, signIn, signUp, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(SessionContext);
  if (!v) throw new Error('useSession fora do SessionProvider');
  return v;
}

/** Mensagem amigável para qualquer erro da API. */
export function errorMessage(err: unknown): string {
  const e = err as { name?: string; code?: string; status?: number; message?: string };
  if (e?.name === 'NetworkError') return 'Sem conexão com o servidor. Verifique a internet.';
  const byCode: Record<string, string> = {
    INVALID_CREDENTIALS: 'E-mail ou senha incorretos.',
    EMAIL_IN_USE: 'Já existe uma conta com este e-mail.',
    INVALID_EMAIL: 'E-mail inválido.',
    WEAK_PASSWORD: 'A senha precisa ter ao menos 8 caracteres.',
    CONFIG_VERSION_CONFLICT: 'Outro celular alterou a configuração enquanto você editava. Juntamos as duas mudanças; revise e salve de novo.',
    DEVICE_OFFLINE: 'O monitor está sem conexão agora.',
    DEVICE_NOT_FOUND: 'Monitor não encontrado.',
    RATE_LIMITED: 'Muitas tentativas. Aguarde um minuto.',
  };
  if (e?.code && byCode[e.code]) return byCode[e.code]!;
  if (e?.status === 429) return byCode.RATE_LIMITED!;
  return e?.message || 'Algo deu errado.';
}
