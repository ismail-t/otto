import { expect, test } from '@playwright/test';
import { launcher, message, openPanel, panel, ready } from './helpers';

test('the confirmation closes itself, and "Your feedback" lists what this person sent', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  // Nothing sent yet from this browser: no list to show.
  await expect(panel(page).getByRole('button', { name: 'Your feedback' })).toHaveCount(0);

  // Ctrl+Enter sends. With the pointer away from the panel, it closes itself.
  await message(page).fill('The date picker skips February.');
  await page.mouse.move(5, 5);
  await message(page).press('Control+Enter');
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  const ref = (await panel(page).locator('strong').textContent()) ?? '';
  expect(ref).toMatch(/^OT-[0-9A-Z]{6}$/);
  await expect(panel(page)).toBeHidden({ timeout: 9000 });
  await expect(launcher(page)).toBeFocused();

  await openPanel(page);
  await panel(page).getByRole('button', { name: 'Your feedback' }).click();
  await expect(panel(page).getByRole('heading', { name: 'Your feedback' })).toBeFocused();
  const item = panel(page).getByRole('listitem');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('The date picker skips February.');
  await expect(item).toContainText(ref);
  await expect(item).toContainText('just now');
  // No status: Otto never tells people when something is fixed.
  await expect(item).not.toContainText(/fixed|progress|done/i);

  await panel(page).getByRole('button', { name: 'Back' }).click();
  await expect(message(page)).toBeFocused();
  await panel(page).getByRole('button', { name: 'Close' }).click();

  // A signed-in user sees only what they sent, not this browser's anonymous feedback.
  await page.evaluate(() => window.Otto.identify({ id: 'user_9' }));
  await openPanel(page);
  await expect(panel(page).getByRole('button', { name: 'Your feedback' })).toHaveCount(0);
});
