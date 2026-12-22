import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests start an in-process Postgres (PGlite); give it time.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
