import { useState } from 'react';

import { Banner, Button, Field, Screen } from '@/components/ui';
import { errorMessage, useSession } from '@/lib/session';

export default function Register() {
  const { signUp } = useSession();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tooShort = password.length > 0 && password.length < 8;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await signUp(name, email, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      {error && <Banner>{error}</Banner>}
      <Field label="Nome" value={name} onChangeText={setName} autoComplete="name" />
      <Field label="E-mail" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field
        label="Senha"
        value={password}
        onChangeText={setPassword}
        secureTextEntry
        autoComplete="new-password"
        error={tooShort ? 'Mínimo de 8 caracteres.' : undefined}
      />
      <Button title="Criar conta" onPress={submit} loading={busy} disabled={!name.trim() || !email || password.length < 8} />
    </Screen>
  );
}
