import { test, expect } from '@playwright/test';

let errors = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
});
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

async function openNowPlaying(page, title) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.getByTestId('track-row').filter({ hasText: title }).first().locator('.row-art').click();
  await expect(page.getByTestId('mini-title')).toHaveText(title);
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); }); // repeat one so the short demo tone stays on this song
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('now-playing')).toBeVisible();
}

test('@phone Now Playing has a Style tab that shows and copies the style note', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await openNowPlaying(page, 'Golden Hour');
  const tabs = page.locator('.np-side .seg [role="tab"]');
  await expect(tabs).toHaveText(['Lyrics', 'Style', 'Up Next', 'Notes']);
  const style = await page.evaluate(() => window.__dmp.engine.track.style);
  expect(style).toBeTruthy();
  await page.getByTestId('panel-style').click();
  await expect(page.getByTestId('panel-style')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('style-note')).toBeVisible();
  expect((await page.getByTestId('style-note').locator('.style-text').textContent()).trim()).toBe(style.trim());
  await expect(page.getByTestId('style-note').locator('.style-text')).toHaveAttribute('dir', 'auto');
  await page.getByTestId('style-copy').click();
  await expect(page.getByTestId('style-copy')).toHaveText('Copied');
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
  if (clip !== null) expect(clip.trim()).toBe(style.trim());
  await expect(page.getByTestId('style-copy')).toHaveText('Copy', { timeout: 4000 });
  // the other tabs still work
  await page.getByTestId('panel-lyrics').click();
  await expect(page.getByTestId('lyrics')).toBeVisible();
  await page.getByTestId('panel-notes').click();
  await expect(page.getByTestId('notes')).toBeVisible();
});

test('@phone the four Now Playing tabs fit on a 375px wide phone without wrapping', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openNowPlaying(page, 'Golden Hour');
  const seg = page.locator('.np-side .seg');
  await seg.scrollIntoViewIfNeeded();
  const boxes = await seg.locator('button').evaluateAll((bs) => bs.map((b) => { const r = b.getBoundingClientRect(); return { top: r.top, left: r.left, right: r.right, scroll: b.scrollWidth, client: b.clientWidth }; }));
  expect(boxes).toHaveLength(4);
  for (const b of boxes) { expect(Math.abs(b.top - boxes[0].top)).toBeLessThan(1); expect(b.scroll).toBeLessThanOrEqual(b.client + 1); expect(b.left).toBeGreaterThanOrEqual(0); expect(b.right).toBeLessThanOrEqual(375); }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('editing the style note refreshes the Style panel right away', async ({ page }) => {
  await openNowPlaying(page, 'Golden Hour');
  await page.getByTestId('panel-style').click();
  await expect(page.getByTestId('style-note')).toBeVisible();
  await page.getByTestId('np-more').click();
  await page.getByTestId('menu-edit').click();
  await page.getByTestId('edit-style').fill('warm acoustic, gentle male vocals');
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('style-note')).toContainText('warm acoustic, gentle male vocals');
});

test('a song without a style note shows the empty message', async ({ page }) => {
  await openNowPlaying(page, 'Golden Hour');
  await page.evaluate(() => { window.__dmp.engine.track.style = ''; window.__dmp.store.emit ? window.__dmp.store.emit('state') : null; });
  await page.getByTestId('panel-style').click();
  const empty = await page.getByTestId('style-empty').count();
  if (!empty) {
    // the store may not re-render on its own: switching tabs forces a render
    await page.getByTestId('panel-lyrics').click();
    await page.getByTestId('panel-style').click();
  }
  await expect(page.getByTestId('style-empty')).toContainText('No style note for this song.');
});
