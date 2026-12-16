import * as SecureStore from 'expo-secure-store';

import type { TokenStore } from './api/client';
import type { Tokens } from './api/types';

const KEY = 'nivel.session';

/** Sessão no Keychain/Keystore; cache em memória para não ler a cada requisição. */
export class SecureTokenStore implements TokenStore {
  private cache: Tokens | null | undefined;

  async get(): Promise<Tokens | null> {
    if (this.cache !== undefined) return this.cache;
    const raw = await SecureStore.getItemAsync(KEY);
    try {
      this.cache = raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      this.cache = null;
    }
    return this.cache;
  }

  async set(t: Tokens | null): Promise<void> {
    this.cache = t;
    if (t) await SecureStore.setItemAsync(KEY, JSON.stringify(t));
    else await SecureStore.deleteItemAsync(KEY);
  }
}
