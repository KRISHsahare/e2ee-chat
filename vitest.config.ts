import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'packages/*',
      'apps/*',
      { test: { name: 'scripts', include: ['scripts/*.test.ts'] } },
      {
        // The same tests again, while everything stored is encrypted.
        test: {
          name: 'web with a passphrase',
          root: 'apps/web',
          include: ['test/{chat-client,messaging,security,files,disappearing}.test.ts'],
          env: { TEST_PASSPHRASE: 'four quiet green kettles' },
          testTimeout: 20_000,
        },
      },
    ],
  },
});
