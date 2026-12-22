import { expect, test } from '@playwright/test';
import {
  API,
  count,
  launcher,
  message,
  openPanel,
  panel,
  ready,
  sendButton,
  widgetErrors,
} from './helpers';

test('if the API is down, the page works and the launcher still shows (NFR resilience)', async ({
  page,
}) => {
  const errors = widgetErrors(page);
  // The API only: the widget files themselves still load.
  await page.route(`${API}/v1/**`, (route) => route.abort('connectionrefused'));
  await page.goto('/');
  await ready(page);
  await page.locator('#export').click();
  await expect(page.locator('#export-count')).toHaveText('Exports started: 1');
  await openPanel(page, { screenshot: false });
  await message(page).fill('Anything');
  await sendButton(page).click();
  await expect(panel(page).getByRole('alert')).toContainText("Couldn't send");
  expect(errors).toEqual([]);
});

test('a failed send keeps the words; retrying never creates a duplicate', async ({
  page,
  request,
}) => {
  const before = await count(request);
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill('The archive takes forever to load.');

  // The server stores it, but the response is lost on the way back.
  await page.route('**/v1/submissions', async (route) => {
    await route.fetch();
    await route.abort('connectionreset');
  });
  await sendButton(page).click();
  await expect(panel(page).getByRole('alert')).toContainText(
    "Couldn't send: the connection dropped. Your words are still here.",
  );
  await expect(message(page)).toHaveValue('The archive takes forever to load.');

  await page.unroute('**/v1/submissions');
  await panel(page).getByRole('button', { name: 'Try again' }).click();
  await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();
  expect(await count(request)).toBe(before + 1);
});

test('rate limiting shows a calm message', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page, { screenshot: false });
  await page.route('**/v1/submissions', (route) =>
    route.fulfill({ status: 429, json: { error: { code: 'rate_limited', message: 'x' } } }),
  );
  await message(page).fill('Hello');
  await sendButton(page).click();
  await expect(panel(page).getByRole('alert')).toContainText(
    'Too much feedback from here just now.',
  );
  await expect(launcher(page)).toBeVisible();
});
