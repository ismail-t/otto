import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

test.describe('proactive prompts (P-05, P-06) and hotspots (P-01)', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('turns prompts on and adds a rule, explaining mistakes', async ({ page }) => {
    await page.goto('/workspaces/aux/projects');
    await page.getByRole('link', { name: /AUX website/ }).click();
    const section = page.getByRole('region', { name: 'Proactive prompts' });
    await expect(section).toContainText('Off.');
    await section.getByRole('link', { name: 'Set up prompts' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Proactive prompts' })).toBeVisible();
    await expectAccessible(page);

    await page.getByLabel('Ask people when they seem stuck').check();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved. Live sites pick this up within a minute.')).toBeVisible();

    const add = page.getByRole('region', { name: 'Add a rule' });
    await add.getByLabel('Only on these pages').fill('reports');
    await add.getByRole('button', { name: 'Add rule' }).click();
    await expect(add.getByText('Give the rule a name.')).toBeVisible();
    await expect(add.getByText('Start each pattern with /, * or https://')).toBeVisible();
    await expect(add.getByLabel('Only on these pages')).toHaveValue('reports'); // Kept.

    await add.getByLabel('Rule name').fill('Stuck on reports');
    await add.getByLabel('What the note asks').fill('Is the report not loading?');
    await add.getByLabel('Only on these pages').fill('/reports*');
    await add.getByLabel('Repeated errors').uncheck();
    await add.getByLabel('Ask this share of people (%)').fill('50');
    await add.getByRole('button', { name: 'Add rule' }).click();

    const saved = page.locator('details', { hasText: 'Stuck on reports' });
    await expect(saved).toBeVisible();
    // The seeded rage clicks on /reports count towards the 7-day preview.
    await expect(saved.locator('summary')).toContainText(/matched 14 times on 1 page/);
    await expectAccessible(page);

    await page.getByRole('link', { name: 'AUX website' }).click();
    await expect(page.getByRole('region', { name: 'Proactive prompts' })).toContainText(
      'On, with 2 rules',
    );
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
