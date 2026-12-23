import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { latest, message, openPanel, panel, ready, sendButton, widgetErrors } from './helpers';

/** The open issue the playground's fake AI matches (e2e/server.ts). */
const KNOWN_ISSUE_ID = '6f1c2d3e-4b5a-4c7d-8e9f-0a1b2c3d4e5f';

const knownIssueOf = async (request: Parameters<typeof latest>[0]) => {
  const { submission } = await latest(request);
  const s = submission as unknown as {
    knownIssueId: string | null;
    knownIssueSame: boolean | null;
    followups: { question: string; answer?: string }[];
  };
  return { id: s.knownIssueId, same: s.knownIssueSame, followups: s.followups };
};

test('"Yes, that\'s it" adds the feedback to the open issue, with no question', async ({
  page,
  request,
}) => {
  const errors = widgetErrors(page);
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken: billing settings never save");
  await sendButton(page).click();

  await expect(
    panel(page).getByRole('heading', { name: 'Looks like others reported this too' }),
  ).toBeVisible();
  await expect(panel(page).getByText('Billing settings don’t save')).toBeVisible();
  const yes = panel(page).getByRole('button', { name: 'Yes, that’s it' });
  await expect(yes).toBeFocused();

  const axe = await new AxeBuilder({ page }).include('otto-widget').analyze();
  expect(axe.violations).toEqual([]);

  await yes.click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await knownIssueOf(request)).toEqual({ id: KNOWN_ISSUE_ID, same: true, followups: [] });
  expect(errors).toEqual([]);
});

test('"No, it\'s different" goes on to the question, then sends', async ({ page, request }) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill("It's broken: billing settings never save");
  await sendButton(page).click();
  await panel(page).getByRole('button', { name: 'No, it’s different' }).click();

  await expect(panel(page).getByRole('button', { name: 'Nothing happened' })).toBeFocused();
  await panel(page).getByRole('button', { name: 'An error showed' }).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await knownIssueOf(request)).toEqual({
    id: KNOWN_ISSUE_ID,
    same: false,
    followups: [{ question: 'What happened when you pressed it?', answer: 'An error showed' }],
  });
});

test('"No, it\'s different" sends straight away when there is no question', async ({
  page,
  request,
}) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await message(page).fill('The billing settings page never saves my VAT number');
  await sendButton(page).click();
  await panel(page).getByRole('button', { name: 'No, it’s different' }).click();
  await expect(panel(page).getByRole('heading', { name: /^Sent/ })).toBeVisible();
  expect(await knownIssueOf(request)).toEqual({ id: KNOWN_ISSUE_ID, same: false, followups: [] });
});
