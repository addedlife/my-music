import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 756, height: 1020 }, hasTouch: true, deviceScaleFactor: 2 });

test('no browser double-tap or pinch zoom, no tap selection, fields 16px on touch, double-tap to edit still works', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  const vp = await page.locator('meta[name=viewport]').getAttribute('content');
  expect(vp).toContain('width=device-width');
  expect(vp).not.toContain('user-scalable=no');
  const ta = (sel) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).touchAction);
  for (const sel of ['html', 'body', '.tab', '[data-testid=track-row]']) expect(await ta(sel), sel).toBe('pan-x pan-y');
  expect(await page.locator('.row-title').first().evaluate((e) => getComputedStyle(e).userSelect)).toBe('none');

  await page.getByTestId('tab-metrics').click();
  await expect(page.getByTestId('view-metrics').locator('h1')).toHaveText('Metrics');
  expect(await ta('.view-in')).toBe('pan-x pan-y');
  // pinch gesture is cancelled
  const cancelled = await page.evaluate(() => { const e = new Event('gesturestart', { cancelable: true }); document.dispatchEvent(e); return e.defaultPrevented; });
  expect(cancelled).toBe(true);
  const scale = await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1);
  expect(scale).toBe(1);

  // inputs on touch screens are at least 16px so focusing them does not zoom
  await page.getByTestId('tab-library').click();
  const fs = await page.getByTestId('search-input').evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  expect(fs).toBeGreaterThanOrEqual(16);
  await page.getByTestId('search-input').tap();
  expect(await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1)).toBe(1);

  // double-tap a title still opens Song Info
  await page.getByTestId('search-input').fill('');
  const row = page.getByTestId('track-row').first();
  await row.locator('.row-title').dblclick();
  await expect(page.getByTestId('edit-sheet')).toBeVisible();
});
