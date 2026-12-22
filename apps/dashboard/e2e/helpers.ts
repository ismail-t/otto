import { existsSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { APP, MAILBOX } from '../playwright.config';

/** The newest sign-in link sent to this address. */
export function lastLinkFor(email: string): string | undefined {
  if (!existsSync(MAILBOX)) return undefined;
  const links = readFileSync(MAILBOX, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { email: string; url: string })
    .filter((l) => l.email === email);
  return links.at(-1)?.url;
}

/** Signs in through the sign-in form and the emailed link, like a person would. */
export async function signIn(page: Page, email = 'tester@aux.co.za') {
  const before = lastLinkFor(email);
  await page.goto('/sign-in');
  await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Email me a sign-in link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect.poll(() => lastLinkFor(email) ?? before).not.toBe(before);
  await page.goto(lastLinkFor(email) ?? '/sign-in');
  await expect(page).toHaveURL(new RegExp(`${APP}/workspaces/`));
}

/** WCAG 2.2 AA checks on the current page. */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    // Next's dev-only overlay is not part of the product.
    .exclude('nextjs-portal')
    .analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}
