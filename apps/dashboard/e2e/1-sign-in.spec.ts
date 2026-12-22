import { expect, test } from '@playwright/test';
import { expectAccessible, lastLinkFor, signIn } from './helpers';

test.describe('sign-in (D-06)', () => {
  test('a signed-out visitor is sent to the sign-in page', async ({ page }) => {
    await page.goto('/workspaces/aux');
    await expect(page).toHaveURL(/\/sign-in$/);
    await expectAccessible(page);
  });

  test('only AUX addresses get a link', async ({ page }) => {
    await page.goto('/sign-in');
    await page.getByLabel('Work email').fill('someone@gmail.com');
    await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
    await expect(
      page.getByText('Otto is for the AUX team. Use your @aux.co.za address.'),
    ).toBeVisible();
    await expect(page.getByLabel('Work email')).toHaveAttribute('aria-invalid', 'true');
    expect(lastLinkFor('someone@gmail.com')).toBeUndefined();
    await expectAccessible(page);
  });

  test('an AUX address signs in with the emailed link, once', async ({ page, context }) => {
    await signIn(page, 'first.time@aux.co.za');
    await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible();
    await expect(page.getByText('first.time@aux.co.za')).toBeVisible();

    // The same link does not work twice.
    const used = lastLinkFor('first.time@aux.co.za') ?? '';
    expect(used).not.toBe('');
    await context.clearCookies();
    await page.goto(used);
    await expect(page).toHaveURL(/\/sign-in\?error=/);
    await expect(page.getByText('That link has expired or was already used')).toBeVisible();
  });

  test('signing out ends the session', async ({ page }) => {
    await signIn(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/workspaces/aux');
    await expect(page).toHaveURL(/\/sign-in$/);
  });
});
