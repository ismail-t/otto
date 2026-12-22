import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // e2e/ holds the Playwright specs (pnpm e2e).
    include: ['test/**/*.test.ts'],
    // Tests start an in-process Postgres (PGlite); give it time.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
