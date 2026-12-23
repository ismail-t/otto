import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { API, latest, message, openPanel, panel, ready, sendButton, widgetErrors } from './helpers';

type Followup = { question: string; answer?: string };
const followupsOf = async (request: Parameters<typeof latest>[0]) =>
  ((await latest(request)).submission as unknown as { followups: Followup[] }).followups;

const ASKED = 'What happened when you pressed it?';

test('vague feedback gets one question with tap answers before sending (P-07)', async ({
  page,
  request,
}) => {
  const errors = widgetErrors(page);
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken. Mail me at jo.private@example.com");
  await sendButton(page).click();

  await expect(panel(page).getByRole('heading', { name: 'A quick follow-up' })).toBeVisible();
  await expect(panel(page).getByText(ASKED)).toBeVisible();
  const choice = panel(page).getByRole('button', { name: 'Nothing happened' });
  await expect(choice).toBeFocused();
  await expect(panel(page).getByRole('textbox', { name: 'Or in your own words' })).toBeVisible();

  const axe = await new AxeBuilder({ page }).include('otto-widget').analyze();
  expect(axe.violations).toEqual([]);

  // One tap answers and sends.
  await choice.click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([{ question: ASKED, answer: 'Nothing happened' }]);
  // The AI only ever sees the draft redacted.
  const drafts = await (await request.get(`${API}/__test/followup-drafts`)).json();
  expect(JSON.stringify(drafts)).not.toContain('jo.private@example.com');
  expect(errors).toEqual([]);
});

test('the follow-up takes a typed answer, can be skipped, and is asked only once (P-07)', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken");
  await sendButton(page).click();
  await panel(page).getByRole('textbox', { name: 'Or in your own words' }).fill('It froze');
  await sendButton(page).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([{ question: ASKED, answer: 'It froze' }]);

  // Back to the feedback: no second question.
  await panel(page).getByRole('button', { name: 'Close' }).click();
  await openPanel(page);
  await message(page).fill("It's broken");
  await sendButton(page).click();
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
  await panel(page).getByRole('textbox', { name: 'Or in your own words' }).fill('ignored');
  await panel(page).getByRole('button', { name: 'Skip and send' }).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await followupsOf(request)).toEqual([{ question: ASKED }]);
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
