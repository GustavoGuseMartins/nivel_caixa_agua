import { QueryClientProvider } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { colors } from '@/components/theme';
import { onForegroundAlert } from '@/lib/push';
import { queryClient, SessionProvider, useSession } from '@/lib/session';

function RootStack() {
  const { status } = useSession();

  // Alerta chegou com o app aberto: atualiza os dados na tela.
  useEffect(() => onForegroundAlert(() => void queryClient.invalidateQueries()), []);

  if (status === 'loading') return null;
  const signedIn = status === 'signedIn';

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.card },
        headerTintColor: colors.text,
        contentStyle: { backgroundColor: colors.bg },
        headerBackTitle: 'Voltar',
      }}
    >
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="index" options={{ title: 'Minhas caixas' }} />
        <Stack.Screen name="device/[id]/index" options={{ title: 'Monitor' }} />
        <Stack.Screen name="device/[id]/config" options={{ title: 'Configurações' }} />
        <Stack.Screen name="device/[id]/wifi" options={{ title: 'Trocar Wi-Fi', gestureEnabled: false }} />
        <Stack.Screen name="add" options={{ title: 'Adicionar monitor', gestureEnabled: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="login" options={{ title: 'Entrar', headerShown: false }} />
        <Stack.Screen name="register" options={{ title: 'Criar conta' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <StatusBar style="dark" />
          <RootStack />
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
