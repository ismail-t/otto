import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const PORT = 3300;
const DB_PORT = 54330;
const LINEAR_PORT = 54340;
export const LINEAR = `http://127.0.0.1:${LINEAR_PORT}`;
export const WEBHOOK_SECRET = 'e2e-linear-webhook-secret';
export const APP = `http://localhost:${PORT}`;
/** Sign-in links land here instead of an inbox (AUTH_DEV_MAILBOX). */
export const MAILBOX = resolve(import.meta.dirname, '.data/e2e/mailbox.jsonl');

/*
 * The real dashboard against an in-memory Postgres with the seed data, fake
 * AI, a fake Linear and local file storage: no Neon, no R2, no model calls,
 * no real Linear, no cost.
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
      command: 'tsx e2e/linear-server.ts',
      port: LINEAR_PORT,
      env: { E2E_LINEAR_PORT: String(LINEAR_PORT) },
      reuseExistingServer: false,
      timeout: 30_000,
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
        // Background jobs run inside the request: no Inngest server needed.
        OTTO_RUN_JOBS_INLINE: '1',
        LINEAR_CLIENT_ID: 'e2e-client',
        LINEAR_CLIENT_SECRET: 'e2e-client-secret',
        LINEAR_OAUTH_URL: LINEAR,
        LINEAR_API_URL: LINEAR,
        LINEAR_WEBHOOK_SECRET: WEBHOOK_SECRET,
        ENCRYPTION_KEY: '',
        NODE_ENV: 'development',
      },
    },
  ],
});
