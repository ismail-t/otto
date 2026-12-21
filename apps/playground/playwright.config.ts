import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
export const API = 'http://localhost:4318';
// 4173 is in the seeded project's allowed origins; 5173 stays free for `pnpm dev`.
const APP = 'http://localhost:4173';

export default defineConfig({
  testDir: 'e2e',
  // One shared in-memory database: run specs one at a time.
  workers: 1,
  fullyParallel: false,
  retries: CI ? 1 : 0,
  forbidOnly: CI,
  reporter: CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: APP,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec/ },
  ],
  webServer: [
    {
      command: 'tsx e2e/server.ts',
      url: `${API}/v1/health`,
      reuseExistingServer: !CI,
      timeout: 60_000,
    },
    {
      command: 'vite --port 4173 --strictPort',
      url: APP,
      env: { OTTO_URL: API },
      reuseExistingServer: !CI,
    },
  ],
});
