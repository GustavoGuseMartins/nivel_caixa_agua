import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Testes de integração compartilham o mesmo banco: rodar em série.
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
