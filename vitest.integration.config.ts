import { defineConfig } from 'vitest/config';

/**
 * Integration tests of server code that imports block components. Playwright cannot load their CSS
 * Modules, so these run in Vitest against a temporary local D1 (`shared/testing/temporary-d1.ts`).
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['resources/**/tests/integration/**/*.integration.test.ts'],
    // Creating the database spawns Wrangler.
    hookTimeout: 60_000,
    testTimeout: 30_000,
  },
});
