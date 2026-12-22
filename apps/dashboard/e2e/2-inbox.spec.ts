import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

test.describe('inbox (D-01) and report page (D-02)', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('shows open reports with their status, and counts per tab', async ({ page }) => {
    const nav = page.getByRole('navigation', { name: 'Feedback status' });
    await expect(nav.getByRole('link', { name: /Open\s*5/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(nav.getByRole('link', { name: /All\s*10/ })).toBeVisible();
    const reports = page.getByRole('table', { name: 'Feedback' });
    await expect(reports.getByRole('row')).toHaveCount(6); // header + 5
    await expect(reports.getByText('Ready for Linear')).toBeVisible();
    await expectAccessible(page);
  });

  test('searches and filters, keeping them in the address', async ({ page }) => {
    await page.getByRole('link', { name: /All\s*10/ }).click();
    await expect(page).toHaveURL(/view=all$/);
    await page.getByLabel('Search feedback').fill('reply email');
    await page.getByLabel('Search feedback').press('Enter');
    await expect(page).toHaveURL(/view=all&q=reply\+email/);
    await expect(page.getByRole('link', { name: /Contact form confirms sending/ })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Feedback' }).getByRole('row')).toHaveCount(2);

    await page.getByLabel('Search feedback').fill('no such words anywhere');
    await page.getByLabel('Search feedback').press('Enter');
    await expect(page.getByText('No matching feedback')).toBeVisible();
    await page.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page).toHaveURL(/\/workspaces\/aux\?view=all$/);

    await page.getByLabel('Type').selectOption('praise');
    await expect(page).toHaveURL(/type=praise/);
    await expect(page.getByRole('table', { name: 'Feedback' }).getByRole('row')).toHaveCount(2);
  });

  test('opens a report with what was said, the write-up and where it came from', async ({
    page,
  }) => {
    await page.getByRole('link', { name: /Contact form confirms sending/ }).click();
    await expect(page).toHaveURL(/\/reports\/OT-000010$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Contact form confirms sending but no reply email arrives',
    );
    await expect(
      page.getByText('Contact form says sent but I never got a reply email'),
    ).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Steps to reproduce' })).toBeVisible();
    await expect(page.getByText(/Not in Linear. Connect Linear in Settings/)).toBeVisible();
    await expectAccessible(page);

    // A report that sent console errors and failed requests shows them.
    await page.goto('/workspaces/aux/reports/OT-000004');
    await expect(page.getByRole('heading', { name: 'Errors' })).toBeVisible();
    await expect(page.getByText('/api/billing')).toBeVisible();
    await expectAccessible(page);
  });

  test('ignores reports in bulk and restores them', async ({ page }) => {
    const table = page.getByRole('table', { name: 'Feedback' });
    await table.getByRole('checkbox', { name: 'Select OT-000006' }).check();
    await table.getByRole('checkbox', { name: 'Select OT-000007' }).check();
    await expect(page.getByText('2 selected')).toBeVisible();
    await page.getByRole('button', { name: 'Ignore' }).click();
    await expect(page.getByText('2 items ignored.')).toBeVisible();
    await expect(table.getByText('OT-000006')).toHaveCount(0);

    await page.getByRole('link', { name: /Ignored\s*3/ }).click();
    await page.getByRole('checkbox', { name: 'Select OT-000006' }).check();
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByText('1 item restored.')).toBeVisible();
    await page.getByRole('link', { name: /Open\s*4/ }).click();
    await expect(
      page.getByRole('table', { name: 'Feedback' }).getByText('OT-000006'),
    ).toBeVisible();
  });

  test('another workspace has its own inbox', async ({ page }) => {
    await page.getByRole('combobox', { name: 'Workspace' }).selectOption('demo-client');
    await expect(page).toHaveURL(/\/workspaces\/demo-client$/);
    await expect(page.getByText('Inbox clear')).toBeVisible();
    await page.goto('/workspaces/demo-client/reports/OT-000010');
    await expect(page.getByText(/could not be found|404/i).first()).toBeVisible();
  });
});
