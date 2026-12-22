import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const PORT = 3300;
const DB_PORT = 54330;
export const APP = `http://localhost:${PORT}`;
/** Sign-in links land here instead of an inbox (AUTH_DEV_MAILBOX). */
export const MAILBOX = resolve(import.meta.dirname, '.data/e2e/mailbox.jsonl');

/*
 * The real dashboard against an in-memory Postgres with the seed data, fake
 * AI and local file storage: no Neon, no R2, no model calls, no cost.
 */
export default defineConfig({
  testDir: 'e2e',
  // One shared database: run specs one at a time, in file order.
  workers: 1,
  fullyParallel: false,
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  timeout: 60_000,
  reporter: CI ? [['github'], ['list']] : 'list',
  use: { baseURL: APP, trace: 'retain-on-failure', ...devices['Desktop Chrome'] },
  webServer: [
    {
      command: 'tsx e2e/db-server.ts',
      port: DB_PORT,
      env: { E2E_DB_PORT: String(DB_PORT) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `next dev --port ${PORT}`,
      url: `${APP}/sign-in`,
      reuseExistingServer: false,
      timeout: 180_000,
      env: {
        NEXT_DIST_DIR: '.next-e2e',
        DATABASE_URL: `postgres://postgres@127.0.0.1:${DB_PORT}/postgres`,
        DATABASE_URL_DIRECT: '',
        APP_URL: APP,
        AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-012345',
        AUTH_ALLOWED_EMAIL_DOMAINS: 'aux.co.za',
        AUTH_DEV_MAILBOX: MAILBOX,
        AI_PROVIDER: 'fake',
        EMBEDDINGS_PROVIDER: 'fake',
        ANTHROPIC_API_KEY: '',
        EMBEDDINGS_API_KEY: '',
        STORAGE_DRIVER: 'local',
        LOCAL_STORAGE_DIR: resolve(import.meta.dirname, '.data/e2e/uploads'),
        INNGEST_DEV: '1',
        NODE_ENV: 'development',
      },
    },
  ],
});
