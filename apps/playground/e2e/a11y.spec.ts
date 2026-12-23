import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { launcher, message, openPanel, panel, ready, sendButton } from './helpers';

/** Where focus is: the element inside our shadow root, or the page's own. */
function focused(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector('otto-widget');
    const inner = host?.shadowRoot?.activeElement;
    if (document.activeElement === host && inner) {
      return { inWidget: true, inDialog: Boolean(inner.closest('[role="dialog"]')), id: inner.id };
    }
    return { inWidget: false, inDialog: false, id: document.activeElement?.id ?? '' };
  });
}

test('keyboard only: open, Tab stays inside, Escape closes and returns focus (W-07)', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await launcher(page).focus();
  await page.keyboard.press('Enter');
  await expect(message(page)).toBeFocused();
  await expect(launcher(page)).toHaveAttribute('aria-expanded', 'true');

  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('Tab');
    expect(await focused(page)).toMatchObject({ inWidget: true, inDialog: true });
  }
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('Shift+Tab');
    expect(await focused(page)).toMatchObject({ inDialog: true });
  }

  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(launcher(page)).toBeFocused();
  await expect(launcher(page)).toHaveAttribute('aria-expanded', 'false');
});

test('point at it by keyboard: Tab to the element, Enter to choose (C-03, W-07)', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  await openPanel(page);
  await panel(page).getByRole('button', { name: 'Point at it' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText("Click the part of the page that's wrong")).toBeVisible();

  for (let i = 0; i < 20 && (await focused(page)).id !== 'export'; i++) {
    await page.keyboard.press('Tab');
  }
  expect((await focused(page)).id).toBe('export');
  await page.keyboard.press('Enter');
  await expect(panel(page).getByText('Export CSV button')).toBeVisible();
  await expect(page.locator('#export-count')).toHaveText('Exports started: 0');

  await panel(page).getByRole('button', { name: 'Point at it' }).count(); // Pinned now: gone.
  await panel(page).getByRole('button', { name: 'Remove pinned element' }).press('Enter');
  await panel(page).getByRole('button', { name: 'Point at it' }).press('Enter');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByRole('button', { name: 'Point at it' })).toBeFocused();
});

for (const colorScheme of ['light', 'dark'] as const) {
  // Otto is light only; a computer set to dark mode must not change that.
  test(`no accessibility violations, computer in ${colorScheme} mode (WCAG 2.2 AA)`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await page.goto('/');
    await ready(page);
    const scan = () =>
      new AxeBuilder({ page })
        .include('otto-widget')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();

    expect((await scan()).violations).toEqual([]);
    await openPanel(page);
    await panel(page).getByRole('button', { name: "See what's sent" }).click();
    await sendButton(page).click(); // Empty: shows the field error.
    await expect(panel(page).getByText('Write a few words first.')).toBeVisible();
    expect((await scan()).violations).toEqual([]);

    await message(page).fill('Is there a way to export to Excel?');
    await sendButton(page).click();
    await expect(panel(page).getByRole('heading', { name: /Sent/ })).toBeVisible();
    expect((await scan()).violations).toEqual([]);

    await panel(page).getByRole('button', { name: 'Your feedback' }).click();
    await expect(panel(page).getByRole('heading', { name: 'Your feedback' })).toBeFocused();
    expect((await scan()).violations).toEqual([]);
  });
}
