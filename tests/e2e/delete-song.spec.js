import { test, expect } from '@playwright/test';

let errors = [];
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });
async function boot(page, url = '/?demo=1') {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url);
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}

test('Delete Song trashes the Drive file, leaves the library, and stays deleted after reload and Sync New Files', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Harbor Lights');
  await page.getByTestId('track-row').filter({ hasText: 'Harbor Lights' }).first().locator('[data-act="more"]').click();
  await page.getByTestId('menu-delete').click();
  await expect(page.getByTestId('confirm')).toContainText('Harbor Lights');
  await expect(page.getByTestId('confirm')).toContainText('trash');
  await expect(page.getByTestId('confirm')).toContainText('30 days');
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Song deleted' })).toBeVisible();
  await expect(page.getByTestId('track-row').filter({ hasText: 'Harbor Lights' })).toHaveCount(0);
  const r = await page.evaluate(() => ({ trashed: window.__dmp.adapter.trashed, deleted: window.__dmp.store.deleted.map((d) => d.fileId), inIndex: window.__dmp.adapter.index.tracks.some((t) => t.title === 'Harbor Lights') }));
  expect(r.trashed.length).toBe(1);
  expect(r.deleted).toEqual(r.trashed);
  expect(r.inIndex).toBe(false);
  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.getByTestId('search-input').fill('Harbor Lights');
  await expect(page.getByTestId('track-row').filter({ hasText: 'Harbor Lights' })).toHaveCount(0);
  await page.evaluate(() => window.__dmp.sync.syncNewFiles());
  expect(await page.evaluate(() => window.__dmp.store.tracks.some((t) => t.title === 'Harbor Lights'))).toBe(false);
});

test('deleting the playing song from Now Playing moves playback on', async ({ page }) => {
  await boot(page);
  await page.getByTestId('track-row').filter({ hasText: 'Golden Hour' }).first().locator('.row-art').click();
  await expect(page.getByTestId('mini-title')).toHaveText('Golden Hour');
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); }); // repeat one: the 1.5s demo tone must not move on by itself
  await page.getByTestId('mini-open').click();
  await page.getByTestId('np-more').click();
  await page.getByTestId('menu-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Song deleted' })).toBeVisible();
  await expect(page.getByTestId('np-title')).not.toHaveText('Golden Hour');
  expect(await page.evaluate(() => window.__dmp.store.tracks.some((t) => t.title === 'Golden Hour'))).toBe(false);
});
