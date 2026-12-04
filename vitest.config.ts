import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@phantom/model': fileURLToPath(new URL('./packages/model/src/index.ts', import.meta.url)),
      '@phantom/clientcontrol': fileURLToPath(
        new URL('./packages/clientcontrol/src/index.ts', import.meta.url),
      ),
    },
  },
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    environment: 'node',
  },
});
