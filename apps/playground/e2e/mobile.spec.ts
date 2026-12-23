import { expect, test } from '@playwright/test';
import { latest, message, openPanel, panel, ready, sendButton } from './helpers';

test('under 640 px the panel is a bottom sheet (W-08)', async ({ page, request, browserName }) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);

  const viewport = page.viewportSize();
  const box = await panel(page).boundingBox();
  expect(viewport && box).toBeTruthy();
  if (!viewport || !box) return;
  expect(box.x).toBe(0);
  expect(Math.round(box.width)).toBe(viewport.width);
  expect(Math.round(box.y + box.height)).toBe(viewport.height);

  // Touch targets are at least 44 px tall.
  const close = await panel(page).getByRole('button', { name: 'Close' }).boundingBox();
  expect(Math.round(close?.height ?? 0)).toBeGreaterThanOrEqual(44);
  const send = await sendButton(page).boundingBox();
  expect(Math.round(send?.height ?? 0)).toBeGreaterThanOrEqual(44);

  await message(page).fill('Table scrolls sideways on my phone.');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();
  const os = browserName === 'webkit' ? 'iOS' : 'Android';
  expect((await latest(request)).evidence.env).toMatchObject({ os });

  await panel(page).getByRole('button', { name: 'Close' }).click();
  await expect(panel(page)).toBeHidden();
});
