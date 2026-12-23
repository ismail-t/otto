import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { API, latest, message, panel, ready, sendButton, widgetErrors } from './helpers';

/** The watcher loads about 3 seconds after the page (P-01). */
async function watcherReady(page: Page) {
  await page.waitForResponse((res) => res.url().endsWith('/w/v1/watch.js'), { timeout: 10_000 });
}

async function rageClick(page: Page, selector: string) {
  const el = page.locator(selector);
  for (let i = 0; i < 3; i++) await el.click({ delay: 20 });
}

const toast = (page: Page) =>
  page.locator('otto-widget').getByRole('region', { name: 'A quick question' });

type PromptEvent = { id: string; outcome: string | null; frictionKind: string };
const events = async (page: Page) =>
  (await (await page.request.get(`${API}/__test/prompt-events`)).json()) as PromptEvent[];
type Signal = { kind: string; url: string; selector: string; count: number };
const signals = async (page: Page) =>
  (await (await page.request.get(`${API}/__test/signals`)).json()) as Signal[];

test('a rage click shows a prompt; "Tell us" opens the widget with the element attached (P-01, P-03)', async ({
  page,
  request,
}) => {
  const errors = widgetErrors(page);
  await page.goto('/');
  await ready(page);
  await watcherReady(page);

  await rageClick(page, '#slow');
  await expect(toast(page)).toBeVisible();
  await expect(toast(page)).toContainText('Stuck on something?');
  // Non-modal: the page keeps focus and keeps working.
  await expect(page.locator('#slow')).toBeFocused();
  // Let the fade-in finish, so contrast is measured on the final colours.
  await toast(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  const axe = await new AxeBuilder({ page }).include('otto-widget').analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html).join(' | ')}`)).toEqual(
    [],
  );

  await toast(page).getByRole('button', { name: 'Tell us' }).click();
  await expect(panel(page)).toBeVisible();
  await expect(toast(page)).toBeHidden();
  await expect(panel(page).getByText('Load archive')).toBeVisible(); // Pinned.
  await message(page).fill('The archive never loads when I click it');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();

  const stored = (await latest(request)) as unknown as {
    submission: { source: string; promptEventId: string };
  };
  expect(stored.submission.source).toBe('friction');
  const [event] = await events(page);
  expect(event).toMatchObject({ id: stored.submission.promptEventId, outcome: 'answered' });
  expect(event?.frictionKind).toBe('rage_click');

  // The signal is counted (for friction issues in Linear) once the page sends it.
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect
    .poll(async () => (await signals(page)).some((s) => s.selector.includes('slow')))
    .toBe(true);
  expect(errors).toEqual([]);
});

test('"Don\'t ask again" is remembered, and blocked pages never prompt (P-06)', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await watcherReady(page);
  await rageClick(page, '#slow');
  await toast(page).getByRole('button', { name: "Don't ask again" }).click();
  await expect(toast(page)).toBeHidden();
  await expect.poll(async () => (await events(page))[0]?.outcome).toBe('muted');

  await page.reload();
  await ready(page);
  await watcherReady(page);
  await rageClick(page, '#slow');
  await page.waitForTimeout(1500);
  await expect(toast(page)).toBeHidden();
});

test('no prompt on a blocked page, but the struggle is still counted (P-01, P-06)', async ({
  page,
}) => {
  await page.goto('/billing');
  await ready(page);
  await watcherReady(page);
  const before = (await events(page)).length;
  await rageClick(page, 'h1');
  await page.waitForTimeout(1500);
  await expect(toast(page)).toBeHidden();
  expect((await events(page)).length).toBe(before);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect
    .poll(async () => (await signals(page)).some((s) => s.url.endsWith('/billing')))
    .toBe(true);
});

test('every rage click is asked about, even after "Not now" (P-03, P-06)', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await watcherReady(page);
  await rageClick(page, '#slow');
  await toast(page).getByRole('button', { name: 'Not now' }).first().click();
  await expect(toast(page)).toBeHidden();
  await page.waitForTimeout(1100); // A new burst of clicks, not the same one.
  await rageClick(page, '#slow');
  await expect(toast(page)).toBeVisible();
  await page.reload();
  await ready(page);
  await watcherReady(page);
  await rageClick(page, 'h1');
  await expect(toast(page)).toBeVisible();
});

test('"Not now" closes the prompt with Escape too', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await watcherReady(page);
  await rageClick(page, '#slow');
  await expect(toast(page)).toBeVisible();
  await toast(page).getByRole('button', { name: 'Tell us' }).focus();
  await page.keyboard.press('Escape');
  await expect(toast(page)).toBeHidden();
  await expect.poll(async () => (await events(page))[0]?.outcome).toBe('dismissed');
});
