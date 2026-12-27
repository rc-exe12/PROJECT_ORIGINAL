import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['test/**/*.test.ts'],
    setupFiles: ['test/setup.ts'],
    testTimeout: 60_000,
    // Against one shared database, files must run one after another so their data does not interleave.
    fileParallelism: !process.env.ORIGINAL_TEST_DATABASE_URL,
  },
});
