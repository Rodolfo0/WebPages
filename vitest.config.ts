import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['resources/**/*.test.{ts,tsx}', 'shared/**/*.test.{ts,tsx}'],
    exclude: ['**/node_modules/**', '**/tests/integration/**'],
    clearMocks: true,
    setupFiles: ['./vitest.setup.ts'],
  },
});
