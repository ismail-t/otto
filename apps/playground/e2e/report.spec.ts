import { expect, test } from '@playwright/test';
import { latest, message, openPanel, panel, ready, sendButton, widgetErrors } from './helpers';

const SECRETS = ['jane.private@example.com', 'hunter2-secret', 'my private notes', 'sk_live_123'];

test('report a bug with context, a screenshot and a pinned element (C-01, C-03 to C-07, N-03)', async ({
  page,
  request,
  browserName,
}) => {
  const errors = widgetErrors(page);
  await page.goto('/settings');
  await ready(page);

  // Things typed into the page must never reach Otto.
  await page.fill('#host-email', SECRETS[0] as string);
  await page.fill('#host-password', SECRETS[1] as string);
  await page.fill('#host-notes', SECRETS[2] as string);
  await page.getByRole('button', { name: 'Save' }).click();

  await page.getByRole('link', { name: 'Reports' }).click();
  await page.locator('#crash').click(); // Uncaught TypeError in the host app.
  // 500 plus console.error. Wait for it: Otto takes its snapshot when the panel opens.
  const failed = page.waitForResponse('**/api/export**');
  await page.locator('#export').click();
  await failed;
  await expect(page.locator('#export-count')).toHaveText('Exports started: 1');

  await openPanel(page);
  await expect(message(page)).toBeFocused();
  await expect(panel(page)).toContainText('1 failed request');
  await expect(panel(page)).toContainText('2 console errors');

  // No type buttons: the AI works out whether it's a bug, an idea or a question.
  await expect(panel(page).getByRole('button', { name: 'Bug' })).toHaveCount(0);
  await message(page).fill('Export CSV does nothing when the EMEA filter is on.');

  // Point at it: the page must not see the click.
  await panel(page).getByRole('button', { name: 'Point at it' }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByText("Click the part of the page that's wrong")).toBeVisible();
  await page.locator('#export').click();
  await expect(page.locator('#export-count')).toHaveText('Exports started: 1');
  await expect(panel(page).getByText('Export CSV button')).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Remove pinned element' })).toBeFocused();

  await panel(page).getByRole('button', { name: "See what's sent" }).click();
  await expect(panel(page).locator('#otto-details')).toContainText(
    'Request: GET /api/export?region=&token= · 500',
  );

  // Otto's own name and words on every site: never the project's, and no email field.
  await expect(panel(page)).toHaveAccessibleName('Send feedback');
  await expect(sendButton(page)).toHaveAccessibleName('Send');
  await expect(panel(page)).not.toContainText('Northwind');
  await expect(panel(page).getByRole('textbox', { name: /Email/ })).toHaveCount(0);
  await sendButton(page).click();

  const heading = panel(page).getByRole('heading', { name: 'Sent. Thanks for telling us.' });
  await expect(heading).toBeFocused();
  const ref = (await panel(page).locator('strong').textContent()) ?? '';
  expect(ref).toMatch(/^OT-[0-9A-Z]{6}$/);
  await expect(panel(page)).toContainText('The team will look into it.');
  await expect(panel(page)).not.toContainText('Fixed');

  const stored = await latest(request);
  expect(stored.submission).toMatchObject({ ref, source: 'manual' });
  expect(stored.evidence.element).toMatchObject({
    selector: '#export',
    tagName: 'button',
    text: 'Export CSV',
    componentName: 'ExportButton',
  });
  expect(stored.evidence.console.some((c) => c.message.includes('Export failed'))).toBe(true);
  expect(stored.evidence.console.some((c) => c.unhandled && c.message.includes('rows'))).toBe(true);
  expect(stored.evidence.network).toContainEqual(
    expect.objectContaining({
      status: 500,
      url: expect.stringContaining('/api/export?region=&token='),
    }),
  );
  const kinds = stored.evidence.trail.map((a) => a.kind);
  expect(kinds).toEqual(expect.arrayContaining(['form_submit', 'route_change', 'click']));
  const browser = { chromium: 'Chrome', firefox: 'Firefox', webkit: 'Safari' }[browserName];
  expect(stored.evidence.env).toMatchObject({ appVersion: 'playground-1.4.2', browser });
  expect(stored.screenshot?.type).toBe('image/jpeg');
  expect(stored.screenshot?.bytes).toBeGreaterThan(1000);
  expect(stored.reporter?.email).toBeNull();
  expect(stored.reporter?.anonymousId).toMatch(/^anon_/);

  const everything = JSON.stringify(stored);
  for (const secret of SECRETS) expect(everything).not.toContain(secret);
  expect(errors).toEqual([]);
});

test('an identified user is recorded with their details (C-08, W-09)', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await ready(page);
  await page.evaluate(() => {
    window.Otto.identify(
      { id: 'user_42', name: 'Ada Park', email: 'ada@northwind.test', traits: { role: 'admin' } },
      { id: 'acct_7', name: 'Northwind', plan: 'scale', mrrCents: 120000 },
    );
    window.Otto.setContext({ workspace: 'emea', beta: true });
  });
  // The site can still say what kind of feedback it is.
  await page.evaluate(() => window.Otto.open({ type: 'idea' }));
  await expect(message(page)).toBeFocused();
  await message(page).fill('Schedule this report to land every Monday.');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();

  const stored = await latest(request);
  expect(stored.submission.type).toBe('idea');
  expect(stored.reporter).toMatchObject({ externalId: 'user_42', email: 'ada@northwind.test' });
  expect(stored.evidence.context).toEqual({ workspace: 'emea', beta: true });
});

test('private areas are left out of the trail and the pinned element', async ({
  page,
  request,
}) => {
  await page.goto('/billing');
  await ready(page);
  await page.locator('#card-on-file').click();
  await page.locator('#iban').click();
  await openPanel(page);
  await panel(page).getByRole('button', { name: 'Point at it' }).click();
  await page.locator('#card-on-file').click();
  await expect(panel(page).getByText('Private element')).toBeVisible();
  await message(page).fill('Billing page looks broken.');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();

  const stored = await latest(request);
  expect(JSON.stringify(stored)).not.toMatch(/4242|Jane Example|GB82/);
  expect(stored.evidence.trail.filter((a) => a.kind === 'click')).toEqual([]);
  expect(stored.evidence.element).toMatchObject({ selector: '#card-on-file' });
});
