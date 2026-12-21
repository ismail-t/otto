import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Each test file starts its own in-process Postgres (PGlite); give it time.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
