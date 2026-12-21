import { defineConfig } from 'drizzle-kit';
import { loadEnv, migrationUrl } from './src/env';

loadEnv();

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema/index.ts',
  out: './migrations',
  // `generate` and `check` never connect, so a placeholder is fine in CI.
  dbCredentials: { url: migrationUrl() ?? 'postgres://localhost:5432/otto' },
  strict: true,
  verbose: true,
});
