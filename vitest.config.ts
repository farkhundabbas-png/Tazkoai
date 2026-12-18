import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@tazko/security': path.resolve(__dirname, 'packages/security/src/index.ts'),
      '@tazko/shared': path.resolve(__dirname, 'packages/shared/src/index.ts'),
      '@tazko/connectors': path.resolve(__dirname, 'packages/connectors/src/index.ts'),
      '@tazko/ai': path.resolve(__dirname, 'packages/ai/src/index.ts'),
      '@tazko/commerce': path.resolve(__dirname, 'packages/commerce/src/index.ts'),
      '@tazko/database': path.resolve(__dirname, 'packages/database/src/index.ts'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    testTimeout: 30000,
    maxWorkers: 4,
    include: ['tests/**/*.test.ts'],
  },
});
