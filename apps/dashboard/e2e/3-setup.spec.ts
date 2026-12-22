import { expect, test } from '@playwright/test';
import { expectAccessible, signIn } from './helpers';

test.describe('project setup and settings (D-04)', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('adds a project and shows its install code', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('link', { name: 'Projects' }).click();
    await expectAccessible(page);
    await page.getByRole('button', { name: 'Add project' }).click();
    await expect(page.getByText('Give the project a name.')).toBeVisible();

    await page.getByLabel('Name').fill('Client portal');
    await page.getByRole('button', { name: 'Add project' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Client portal' })).toBeVisible();
    const snippet = page.locator('pre code');
    await expect(snippet).toContainText('/w/v1/loader.js');
    await expect(snippet).toContainText('data-project="pk_live_');
    await page.getByRole('button', { name: 'Copy' }).click();
    await expect(page.getByText('Copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('pk_live_');
    await expectAccessible(page);
  });

  test('saves allowed addresses, privacy and look, and explains mistakes', async ({ page }) => {
    await page.goto('/workspaces/aux/projects');
    await page.getByRole('link', { name: /AUX website/ }).click();

    const domains = page.getByLabel('Allowed web addresses');
    await domains.fill('client.example\nhttps://example.com/some/path');
    await page.getByLabel('Brand colour').fill('green');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Check the highlighted fields.')).toBeVisible();
    await expect(page.getByText('Not a web address: https://example.com/some/path')).toBeVisible();
    await expect(page.getByText('Use a hex colour like #17785A.')).toBeVisible();
    // What was typed is kept.
    await expect(domains).toHaveValue('client.example\nhttps://example.com/some/path');
    await expectAccessible(page);

    await domains.fill('client.example\nhttps://*.client.example');
    await page.getByLabel('Brand colour').fill('#4F46E5');
    await page.getByLabel('Name shown in the widget').fill('Client');
    await page.getByLabel('Take screenshots').uncheck();
    await page.getByLabel('Button position').selectOption('bottom-left');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Saved. Live sites pick this up within a minute.')).toBeVisible();

    await page.reload();
    await expect(domains).toHaveValue('https://client.example\nhttps://*.client.example');
    await expect(page.getByLabel('Take screenshots')).not.toBeChecked();
    await expect(page.getByLabel('Button position')).toHaveValue('bottom-left');
  });

  test('shows AI usage and changes the monthly limit', async ({ page }) => {
    await page.getByRole('link', { name: 'Settings' }).click();
    await expect(page.getByRole('heading', { name: /AI usage in/ })).toBeVisible();
    await expectAccessible(page);
    await page.getByLabel('Monthly limit, in tokens').fill('lots');
    await page.getByRole('button', { name: 'Save limit' }).click();
    await expect(page.getByText('Enter a whole number of tokens, 0 or more.')).toBeVisible();
    await page.getByLabel('Monthly limit, in tokens').fill('2,000,000');
    await page.getByRole('button', { name: 'Save limit' }).click();
    await expect(page.getByText('Saved.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('0% of 2,000,000')).toBeVisible();
  });
});
