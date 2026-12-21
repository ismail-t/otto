import { expect, test } from '@playwright/test';
import { latest, message, openPanel, panel, ready, sendButton } from './helpers';

test('consent mode captures nothing until the host grants it (NFR consent)', async ({
  page,
  request,
}) => {
  await page.goto('/consent.html');
  await ready(page);
  await page.locator('#crash').click();
  await page.locator('#export').click();

  await openPanel(page, { screenshot: false });
  await expect(panel(page)).toContainText(
    'Otto also sends the page address and your browser details.',
  );
  await expect(panel(page).getByText('Taking screenshot…')).toHaveCount(0);
  await expect(panel(page).getByRole('img', { name: /Screenshot/ })).toHaveCount(0);
  await message(page).fill('Sent before consent.');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();

  const stored = await latest(request);
  expect(stored.evidence).toMatchObject({
    console: [],
    network: [],
    trail: [],
    screenshotKey: null,
  });
  expect(await page.evaluate(() => localStorage.getItem('otto.anonymousId'))).toBeNull();
  await panel(page).getByRole('button', { name: 'Done' }).click();

  // Consent granted: capture starts from now.
  await page.evaluate(() => window.Otto.setConsent(true));
  await page.locator('#export').click();
  await openPanel(page);
  await expect(panel(page)).toContainText('1 failed request');
});
