import type { OttoApi } from '@otto/widget/types';
import { type APIRequestContext, expect, type Page } from '@playwright/test';

export const API = 'http://localhost:4318';
/** The seeded Demo app project's display name. */
export const PROJECT = 'Northwind';

declare global {
  interface Window {
    Otto: OttoApi;
  }
}

export const launcher = (page: Page) =>
  page.locator('otto-widget').getByRole('button', { name: 'Feedback' });
/** Named after the project, or plain "Send feedback" when the API could not be reached. */
export const panel = (page: Page) => page.getByRole('dialog', { name: /^Send feedback/ });
export const message = (page: Page) =>
  panel(page).getByRole('textbox', { name: "What's going on?" });
export const sendButton = (page: Page) =>
  panel(page).getByRole('button', { name: /^Send( to .+)?$/ });

export async function ready(page: Page) {
  await expect(launcher(page)).toBeVisible();
}

/** Opens the panel and waits for the screenshot (or its absence) to settle. */
export async function openPanel(page: Page, { screenshot = true } = {}) {
  await launcher(page).click();
  await expect(panel(page)).toBeVisible();
  if (screenshot) {
    await expect(panel(page).getByRole('img', { name: /Screenshot of this page/ })).toBeVisible({
      timeout: 15_000,
    });
  }
}

export interface StoredReport {
  submission: { ref: string; type: string | null; text: string; source: string };
  evidence: {
    screenshotKey: string | null;
    element: Record<string, unknown> | null;
    console: { level: string; message: string; unhandled?: boolean }[];
    network: { method: string; url: string; status: number }[];
    trail: { kind: string; selector?: string; text?: string; to?: string }[];
    env: Record<string, unknown>;
    context: Record<string, unknown> | null;
  };
  reporter: { externalId: string | null; anonymousId: string | null; email: string | null } | null;
  screenshot: { type: string; bytes: number } | null;
}

export async function latest(request: APIRequestContext): Promise<StoredReport> {
  return (await request.get(`${API}/__test/latest`)).json();
}

export async function count(request: APIRequestContext): Promise<number> {
  return ((await (await request.get(`${API}/__test/count`)).json()) as { submissions: number })
    .submissions;
}

/** Errors thrown by the widget itself into the page. Must stay empty. */
export function widgetErrors(page: Page): Error[] {
  const errors: Error[] = [];
  page.on('pageerror', (err) => {
    if (/\/w\/v1\/|otto/i.test(err.stack ?? '')) errors.push(err);
  });
  return errors;
}
