import { Link } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, space } from '@/components/theme';
import { Banner, Button, Field, P, Title } from '@/components/ui';
import { errorMessage, useSession } from '@/lib/session';

export default function Login() {
  const { signIn } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: space.lg, gap: space.md, flex: 1, justifyContent: 'center' }}>
        <Title>Monitor de nível</Title>
        <P muted>Acompanhe sua caixa d'água de onde estiver.</P>
        {error && <Banner>{error}</Banner>}
        <Field label="E-mail" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
        <Field label="Senha" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" onSubmitEditing={submit} />
        <Button title="Entrar" onPress={submit} loading={busy} disabled={!email || !password} testID="login-submit" />
        <Link href="/register" style={{ textAlign: 'center', marginTop: space.md }}>
          <Text style={{ color: colors.primary, fontSize: 16 }}>Criar conta</Text>
        </Link>
      </View>
    </SafeAreaView>
  );
}
