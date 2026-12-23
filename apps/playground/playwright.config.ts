import { release } from 'node:os';
import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
/**
 * Playwright's WebKit no longer runs on macOS 14 or older (its frozen build
 * can't open a page). CI runs on Linux, where it does; old Macs skip it.
 */
const WEBKIT = !(process.platform === 'darwin' && Number(release().split('.')[0]) < 24);
if (!WEBKIT && !process.env.TEST_WORKER_INDEX)
  console.warn('Skipping WebKit: it needs macOS 15 or newer here. CI still runs it.');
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
  // PRD browser support: Chrome, Edge (same engine), Firefox and Safari, on desktop and phones.
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec/ },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: /mobile\.spec/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testIgnore: /mobile\.spec/ },
    ...(WEBKIT
      ? [
          { name: 'webkit', use: { ...devices['Desktop Safari'] }, testIgnore: /mobile\.spec/ },
          { name: 'iphone', use: { ...devices['iPhone 14'] }, testMatch: /mobile\.spec/ },
        ]
      : []),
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
