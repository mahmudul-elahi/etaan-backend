import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['test/e2e/**/*.e2e-spec.ts'],
    setupFiles: ['test/e2e/setup.ts'],
    globalSetup: ['test/e2e/global-setup.ts'],
    // Videos are processed by the queue worker inside the test app.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
