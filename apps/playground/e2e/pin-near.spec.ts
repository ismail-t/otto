import { expect, test } from '@playwright/test';
import { openPanel, panel, ready } from './helpers';

test('pointing at something moves the panel next to it, like a comment (C-03)', async ({
  page,
}) => {
  await page.goto('/reports');
  await ready(page);
  await openPanel(page);
  const view = page.viewportSize() ?? { width: 0, height: 0 };
  const corner = await panel(page).boundingBox();
  expect(Math.round((corner?.x ?? 0) + (corner?.width ?? 0))).toBe(view.width - 24);

  await panel(page).getByRole('button', { name: 'Point at it' }).click();
  await page.locator('#export').click();
  await expect(panel(page).getByText('Export CSV button')).toBeVisible();
  // The panel fades up 8 px as it comes back: measure once it has settled.
  await panel(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));

  const el = await page.locator('#export').boundingBox();
  const box = await panel(page).boundingBox();
  if (!el || !box) throw new Error('missing boxes');
  // Just below or just above the button, and lined up with it.
  const below = box.y - (el.y + el.height);
  const above = el.y - (box.y + box.height);
  expect(Math.min(Math.abs(below - 12), Math.abs(above - 12))).toBeLessThan(2);
  // Lined up with its left edge, but never past the screen's 16 px margin.
  const expectedX = Math.min(Math.max(el.x, 16), view.width - box.width - 16);
  expect(Math.abs(box.x - expectedX)).toBeLessThan(2);
  // The element is outlined so it's clear what the feedback is about.
  const outline = page.locator('otto-widget').locator('div.border-accent[aria-hidden="true"]');
  await expect(outline).toBeVisible();

  // Unpinned: back to its corner.
  await panel(page).getByRole('button', { name: 'Remove pinned element' }).click();
  const back = await panel(page).boundingBox();
  expect(Math.round((back?.x ?? 0) + (back?.width ?? 0))).toBe(view.width - 24);
  await expect(outline).toHaveCount(0);
});
