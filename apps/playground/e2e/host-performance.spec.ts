import { type CDPSession, expect, type Page, test } from '@playwright/test';

/**
 * PRD non-functional requirements, host performance: under 50 ms of main-thread
 * time on load, no layout shift, passive listeners. Measured on a bare page,
 * with and without Otto, on a CPU slowed 4×, so what's left is Otto's cost.
 */
test.skip(({ browserName }) => browserName !== 'chromium', 'Uses the Chrome DevTools Protocol');

const SLOWDOWN = 4;
const BUDGET_MS = 50;
/** Long enough for the loader, its config call and the friction watcher (3 s). */
const SETTLE_MS = 4500;
const RUNS = 5;

async function mainThreadMs(page: Page, withOtto: boolean): Promise<number> {
  if (!withOtto) await page.route('**/w/v1/**', (route) => route.abort());
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: SLOWDOWN });
  await page.goto('/perf.html', { waitUntil: 'load' });
  await page.waitForTimeout(SETTLE_MS);
  // Read first: any Playwright query injects its own script into the page.
  const { metrics } = await cdp.send('Performance.getMetrics');
  const task = metrics.find((m) => m.name === 'TaskDuration')?.value ?? 0;
  await cdp.detach();
  if (withOtto) await expect(page.locator('otto-widget')).toBeAttached();
  return task * 1000;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

test(`Otto adds under ${BUDGET_MS} ms of main-thread time to a page, on a ${SLOWDOWN}× slower CPU`, async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const runs = { without: [] as number[], with: [] as number[] };
  // The browser's first page load is far slower whatever is on it: not counted.
  const warm = await browser.newContext();
  await mainThreadMs(await warm.newPage(), true);
  await warm.close();
  for (let i = 0; i < RUNS; i++) {
    for (const withOtto of [false, true]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      runs[withOtto ? 'with' : 'without'].push(await mainThreadMs(page, withOtto));
      await context.close();
    }
  }
  const cost = median(runs.with) - median(runs.without);
  test.info().annotations.push({
    type: 'main-thread',
    description: `Otto ${cost.toFixed(1)} ms (page with ${median(runs.with).toFixed(1)}, without ${median(runs.without).toFixed(1)})`,
  });
  console.log(`Otto main-thread cost: ${cost.toFixed(1)} ms at ${SLOWDOWN}× slowdown`);
  expect(cost).toBeLessThan(BUDGET_MS);
});

test('Otto never shifts the page layout, even when the panel opens', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __shift: number };
    w.__shift = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries() as unknown as { value: number }[]) w.__shift += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto('/perf.html');
  const launcher = page.locator('otto-widget').getByRole('button', { name: 'Feedback' });
  await expect(launcher).toBeVisible();
  await page.waitForTimeout(3500);
  await launcher.click();
  await expect(page.getByRole('dialog', { name: 'Send feedback' })).toBeVisible();
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as unknown as { __shift: number }).__shift)).toBe(0);
});

test('Otto adds no listener that can block scrolling', async ({ page }) => {
  await page.goto('/perf.html');
  await expect(page.locator('otto-widget').getByRole('button', { name: 'Feedback' })).toBeVisible();
  await page.waitForTimeout(3500);
  const cdp = await page.context().newCDPSession(page);
  const blocking: string[] = [];
  for (const expression of ['window', 'document']) {
    const { result } = await cdp.send('Runtime.evaluate', { expression });
    const { listeners } = await cdp.send('DOMDebugger.getEventListeners', {
      objectId: result.objectId as string,
    });
    for (const l of listeners) {
      if (
        ['touchstart', 'touchmove', 'wheel', 'mousewheel', 'scroll'].includes(l.type) &&
        !l.passive
      ) {
        blocking.push(`${expression} ${l.type}`);
      }
    }
  }
  expect(blocking).toEqual([]);
});
