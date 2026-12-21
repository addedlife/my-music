import { test, expect } from '@playwright/test';

// The live scroller of the current view (a redraw replaces it, so always look it up fresh).
const metrics = (page) => page.evaluate(() => { const e = document.querySelector('.view-in .scroller'); return e ? { top: e.scrollTop, max: e.scrollHeight - e.clientHeight } : { top: -1, max: -1 }; });
const scrollTo = (page, y) => page.evaluate((y) => { document.querySelector('.view-in .scroller').scrollTop = y; }, y);
async function scrollable(page, min) {
  await expect.poll(async () => (await metrics(page)).max, { timeout: 10000 }).toBeGreaterThan(min);
}

test('the fourth tab is Settings with a gear icon, and the screen is titled Settings', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  const tab = page.getByTestId('tab-offline');
  await expect(tab).toContainText('Settings');
  await expect(tab.locator('svg')).toHaveCount(1);
  await tab.click();
  await expect(page.getByTestId('view-offline').locator('h1')).toHaveText('Settings');
  await expect(page.locator('body')).not.toContainText('Offline & Sync');
  // everything that was on the old screen is still there
  for (const t of ['Google Drive', 'Song edits', 'Sync', 'Suno Exporter', 'Downloads', 'Storage', 'Auto-cache', 'About', 'Backup']) await expect(page.locator('.o-grid')).toContainText(t);
});

test('Settings stays where you scrolled while background progress updates redraw it', async ({ page }) => {
  await page.setViewportSize({ width: 756, height: 700 });
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('thumbs-status')).toBeVisible();
  await scrollable(page, 300);
  await scrollTo(page, 150);
  expect((await metrics(page)).top).toBe(150);
  // progress ticks from the thumbnail job, downloads, sync status and song edits, spread over a few seconds
  for (let i = 0; i < 6; i++) {
    await page.evaluate(() => {
      const d = window.__dmp;
      d.thumbs.dispatchEvent(new Event('progress'));
      d.downloads.dispatchEvent(new Event('progress'));
      d.sync.dispatchEvent(new Event('status'));
      d.edits.dispatchEvent(new Event('status'));
      d.store.emit('offline');
    });
    await page.waitForTimeout(400);
    expect((await metrics(page)).top, 'after progress tick ' + i).toBe(150);
  }
  // a real background download run, which reports progress per song
  await page.getByTestId('dl-all').evaluate((b) => b.click());
  await page.waitForTimeout(2500);
  expect((await metrics(page)).top).toBe(150);
  await scrollTo(page, 260);
  await page.waitForTimeout(1500);
  expect((await metrics(page)).top).toBe(260);
});

for (const [tab, name] of [['metrics', 'Metrics'], ['playlists', 'Playlists']]) {
  test(name + ' stays where you scrolled while downloads and sync update in the background', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 520 });
    await page.goto('/?demo=1');
    await expect(page.getByTestId('track-row').first()).toBeVisible();
    await page.getByTestId('tab-' + tab).click();
    await scrollable(page, 60);
    const want = Math.min(120, (await metrics(page)).max);
    await scrollTo(page, want);
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => { const d = window.__dmp; d.store.emit('offline'); d.store.emit('state'); });
      await page.waitForTimeout(300);
      expect((await metrics(page)).top, 'tick ' + i).toBe(want);
    }
  });
}
