import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Tests run in Node without the Void plugin: `void/db` is mocked (tests/db/setup.ts), and
// `@schema` is resolved the same way Void's plugin resolves it.
export default defineConfig({
  resolve: {
    alias: { '@schema': fileURLToPath(new URL('./db/schema.ts', import.meta.url)) },
  },
  test: {
    projects: [
      {
        extends: true,
        test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] },
      },
      {
        extends: true,
        test: {
          name: 'db',
          include: ['tests/db/**/*.test.ts'],
          setupFiles: ['tests/db/setup.ts'],
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
