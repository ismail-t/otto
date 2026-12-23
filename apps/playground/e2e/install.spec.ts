import { expect, test } from '@playwright/test';
import { API, launcher, openPanel, panel, ready, widgetErrors } from './helpers';

test('one script tag installs Otto; the panel loads only when needed (W-01)', async ({ page }) => {
  const requests: { url: string; method: string }[] = [];
  page.on('request', (r) => requests.push({ url: r.url(), method: r.method() }));
  const errors = widgetErrors(page);

  await page.goto('/');
  await ready(page);
  expect(await page.evaluate(() => typeof window.Otto.version)).toBe('string');

  const config = requests.filter((r) => r.url.startsWith(`${API}/v1/config`));
  expect(config.map((r) => r.method)).toEqual(['GET']); // A simple request: no CORS preflight.
  expect(requests.some((r) => r.url.endsWith('/w/v1/ui.js'))).toBe(false);

  await openPanel(page);
  expect(requests.some((r) => r.url.endsWith('/w/v1/ui.js'))).toBe(true);
  expect(errors).toEqual([]);
});

test('host CSS cannot reach the widget, and the widget leaves the page alone (W-04)', async ({
  page,
}) => {
  await page.goto('/');
  await ready(page);
  const pageButton = page.locator('#slow');
  const before = await pageButton.evaluate(
    (el) => getComputedStyle(el).cssText || JSON.stringify(getComputedStyle(el)),
  );

  const style = await launcher(page).evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      font: s.fontSize,
      height: s.height,
      spacing: s.letterSpacing,
      family: s.fontFamily,
      border: s.borderTopWidth,
    };
  });
  // The host sets a 3px pink border on every element; the launcher keeps its own 1px one.
  expect(style).toMatchObject({ font: '14px', height: '40px', spacing: 'normal', border: '1px' });
  expect(style.family).toContain('Trebuchet MS'); // Inherits the host's font on purpose.

  // The page has `[role="dialog"] { display: none !important }`; ours still shows.
  await openPanel(page);
  const text = await panel(page).evaluate((el) => {
    const s = getComputedStyle(el.querySelector('textarea') as Element);
    return { size: s.fontSize, spacing: s.letterSpacing };
  });
  expect(text).toEqual({ size: '14px', spacing: 'normal' });

  const after = await pageButton.evaluate(
    (el) => getComputedStyle(el).cssText || JSON.stringify(getComputedStyle(el)),
  );
  expect(after).toBe(before);
});
