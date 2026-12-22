import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { WEBHOOK_SECRET } from '../playwright.config';
import { expectAccessible, signIn } from './helpers';

/*
 * Linear (milestone 6, L-01 to L-04) against a fake Linear: connect, choose a
 * team, send an older report, disconnect. Runs in order: one shared database.
 */
test.describe.configure({ mode: 'serial' });

test.describe('Linear', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('connects a Linear workspace from Settings', async ({ page }) => {
    await page.goto('/workspaces/aux/settings');
    const section = page.getByRole('region', { name: 'Linear' });
    await expect(section.getByText(/all feedback Otto receives from then on/)).toBeVisible();
    await expectAccessible(page);

    await section.getByRole('link', { name: 'Connect Linear' }).click();
    await expect(page).toHaveURL(/\/workspaces\/aux\/settings\?linear=connected/);
    await expect(page.getByText('Linear is connected. New feedback will go there.')).toBeVisible();
    await expect(section.getByRole('link', { name: 'Otto Test' })).toBeVisible();
    await expect(
      section.getByText('Added as customer requests on the existing issue.'),
    ).toBeVisible();
    await expectAccessible(page);
  });

  test('chooses the Linear team for a project', async ({ page }) => {
    await page.goto('/workspaces/aux/projects');
    await page.getByRole('link', { name: /AUX website/ }).click();
    const team = page.getByLabel('Team for new issues');
    await expect(team).toHaveValue('');
    await team.selectOption({ label: 'Engineering (ENG)' });
    await page.getByRole('button', { name: 'Save team' }).click();
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Team for new issues')).toHaveValue('team-eng');
    await expectAccessible(page);
  });

  test('sends a report that arrived before Linear was connected', async ({ page }) => {
    await page.goto('/workspaces/aux');
    await page.getByRole('link', { name: /Contact form confirms sending/ }).click();
    const panel = page.getByRole('region', { name: 'Linear' });
    await expect(
      panel.getByText('Not in Linear: it arrived before Linear was connected.'),
    ).toBeVisible();
    await expectAccessible(page);

    await panel.getByRole('button', { name: 'Send to Linear' }).click();
    // Sending runs inside the request here (no job runner), so allow for it.
    await expect(panel.getByRole('link', { name: /ENG-1/ })).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText(/new issue · in triage/)).toBeVisible();
    await expect(page.getByText('Sent to Linear').first()).toBeVisible();
    await expectAccessible(page);
  });

  test('refuses webhooks without a valid signature', async ({ request }) => {
    const body = JSON.stringify({
      action: 'update',
      type: 'Issue',
      organizationId: 'org-unknown',
      webhookTimestamp: Date.now(),
      data: { id: 'issue-1' },
    });
    const sign = (secret: string) => createHmac('sha256', secret).update(body).digest('hex');

    const forged = await request.post('/api/linear/webhook', {
      data: body,
      headers: { 'content-type': 'application/json', 'linear-signature': sign('wrong') },
    });
    expect(forged.status()).toBe(401);
    const unsigned = await request.post('/api/linear/webhook', { data: body });
    expect(unsigned.status()).toBe(401);

    const signed = await request.post('/api/linear/webhook', {
      data: body,
      headers: { 'content-type': 'application/json', 'linear-signature': sign(WEBHOOK_SECRET) },
    });
    expect(signed.status()).toBe(200);
  });

  test('disconnects Linear', async ({ page }) => {
    await page.goto('/workspaces/aux/settings');
    const section = page.getByRole('region', { name: 'Linear' });
    await section.getByRole('button', { name: 'Disconnect' }).click();
    await expect(page.getByText('Linear is disconnected. Feedback stays in Otto.')).toBeVisible();
    await expect(section.getByRole('link', { name: 'Connect Linear' })).toBeVisible();
    await expectAccessible(page);
  });
});
