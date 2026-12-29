import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Integration suites import worker source and need the
    // built runner protocol; they run via `npm run test:integration`
    // (which builds it first), not in the default gate.
    exclude: ['test/integration/**', '**/node_modules/**', '**/dist/**'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    pool: 'forks',
  },
});
