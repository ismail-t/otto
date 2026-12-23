import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { API, latest, message, openPanel, panel, ready, sendButton, widgetErrors } from './helpers';

type Followup = { question: string; answer?: string };
const followupsOf = async (request: Parameters<typeof latest>[0]) =>
  ((await latest(request)).submission as unknown as { followups: Followup[] }).followups;

test('vague feedback gets up to two follow-up questions before sending (P-07)', async ({
  page,
  request,
}) => {
  const errors = widgetErrors(page);
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken. Mail me at jo.private@example.com");
  await sendButton(page).click();

  const first = panel(page).getByRole('textbox', { name: 'What were you trying to do?' });
  await expect(panel(page).getByRole('heading', { name: 'A quick follow-up' })).toBeVisible();
  await expect(first).toBeFocused();
  await expect(
    panel(page).getByRole('textbox', { name: 'What did you expect to happen instead?' }),
  ).toBeVisible();

  const axe = await new AxeBuilder({ page }).include('otto-widget').analyze();
  expect(axe.violations).toEqual([]);

  await first.fill('Export the filtered list to CSV');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();

  expect(await followupsOf(request)).toEqual([
    { question: 'What were you trying to do?', answer: 'Export the filtered list to CSV' },
    { question: 'What did you expect to happen instead?' },
  ]);
  // The AI only ever sees the draft redacted.
  const drafts = await (await request.get(`${API}/__test/followup-drafts`)).json();
  expect(JSON.stringify(drafts)).not.toContain('jo.private@example.com');
  expect(errors).toEqual([]);
});

test('follow-up questions can be skipped, and are asked only once (P-07)', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken");
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: 'A quick follow-up' })).toBeVisible();

  // Back to the feedback: no second round of questions.
  await panel(page).getByRole('button', { name: 'Edit your feedback' }).click();
  await expect(message(page)).toBeFocused();
  await message(page).fill("It's broken on the reports page");
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([]);

  await panel(page).getByRole('button', { name: 'Close' }).click();
  await openPanel(page);
  await message(page).fill("It's broken again");
  await sendButton(page).click();
  await panel(page).getByRole('textbox', { name: 'What were you trying to do?' }).fill('ignored');
  await panel(page).getByRole('button', { name: 'Skip and send' }).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([
    { question: 'What were you trying to do?' },
    { question: 'What did you expect to happen instead?' },
  ]);
});

test('clear feedback is sent straight away (P-07)', async ({ page, request }) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill('The export button on the reports page does nothing when filtered');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([]);
});
