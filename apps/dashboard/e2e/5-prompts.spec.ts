import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

test.describe('where people struggle (P-01)', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('shows where people struggle', async ({ page }) => {
    await page.getByRole('link', { name: 'Where people struggle' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Where people struggle' }),
    ).toBeVisible();
    const table = page.getByRole('table', { name: 'Friction hotspots, most first' });
    await expect(table.getByRole('row', { name: /\/reports.*Rage clicks.*14/ })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole('link', { name: 'Last 30 days' }).click();
    await expect(page.getByRole('link', { name: 'Last 30 days' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });
});
