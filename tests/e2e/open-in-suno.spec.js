import { test, expect } from '@playwright/test';

const SUNO_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SUNO_URL = 'https://suno.com/song/' + SUNO_ID;
const DRIVE_ID = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';

let errors = [];
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

async function boot(page) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.route('https://suno.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Suno</body></html>' }));
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(page.getByTestId('count')).toHaveText('30 songs');
}

async function setSongIds(page, patch) {
  await page.evaluate((patch) => {
    const c = window.__dmp;
    const apply = (t) => (patch[t.fileId] !== undefined ? { ...t, songId: patch[t.fileId] } : t);
    c.adapter.index = { ...c.adapter.index, tracks: c.adapter.index.tracks.map(apply) };
    c.adapter.persistIndex();
    const raw = c.store.rawIndex || c.adapter.index;
    c.store.setIndex({ ...raw, tracks: (raw.tracks || []).map(apply) }, c.store.extraTracks);
  }, patch);
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}

async function searchOne(page, title) {
  await page.getByTestId('search-input').fill(title);
  await expect(page.getByTestId('count')).toHaveText('1 song');
  await expect(page.getByTestId('track-row').first()).toContainText(title);
}

test('tracks with a valid Suno song ID show Open in Suno and open the Suno song page', async ({ page, context }) => {
  await boot(page);
  await setSongIds(page, { 'demo-004': SUNO_ID });
  await searchOne(page, 'Harbor Lights');
  const row = page.getByTestId('track-row').first();
  await expect(row).toHaveAttribute('data-id', 'demo-004');
  await row.getByTestId('row-more').click();
  const item = page.getByTestId('menu-open-suno');
  await expect(item).toBeVisible();
  await expect(item).toContainText('Open in Suno');
  const popupPromise = context.waitForEvent('page');
  await item.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(SUNO_URL);
  await expect(page.getByTestId('track-menu')).toHaveCount(0);
  await popup.close();
});

test('Now Playing More menu also offers Open in Suno for a Suno song', async ({ page, context }) => {
  await boot(page);
  await setSongIds(page, { 'demo-004': SUNO_ID });
  await searchOne(page, 'Harbor Lights');
  await page.getByTestId('track-row').first().locator('.row-art').click();
  await expect(page.getByTestId('mini-title')).toHaveText('Harbor Lights');
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); });
  await page.getByTestId('mini-open').click();
  await page.getByTestId('np-more').click();
  const item = page.getByTestId('menu-open-suno');
  await expect(item).toBeVisible();
  await expect(item).toContainText('Open in Suno');
  const popupPromise = context.waitForEvent('page');
  await item.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(SUNO_URL);
  await expect(page.getByTestId('track-menu')).toHaveCount(0);
  await popup.close();
});

test('tracks without a valid Suno song ID do not show a Suno link', async ({ page }) => {
  await boot(page);
  await page.getByTestId('track-row').first().getByTestId('row-more').click();
  await expect(page.getByTestId('track-menu')).toBeVisible();
  await expect(page.getByTestId('menu-open-suno')).toHaveCount(0);
  await expect(page.getByTestId('track-menu')).not.toContainText('Open in Suno');
  await page.getByTestId('view-title').click();
  await expect(page.getByTestId('track-menu')).toHaveCount(0);

  await setSongIds(page, { 'demo-004': '', 'demo-006': DRIVE_ID, 'demo-008': 'demo-song-8' });
  for (const title of ['Harbor Lights', 'Golden Hour', 'River Song']) {
    await searchOne(page, title);
    await page.getByTestId('track-row').first().getByTestId('row-more').click();
    await expect(page.getByTestId('track-menu')).toBeVisible();
    await expect(page.getByTestId('menu-open-suno')).toHaveCount(0);
    await expect(page.getByTestId('track-menu').locator('a[href*="suno.com"]')).toHaveCount(0);
    await page.getByTestId('view-title').click();
    await expect(page.getByTestId('track-menu')).toHaveCount(0);
  }
});

test('@phone Open in Suno is tappable and the menu closes after the tap', async ({ page, context }) => {
  await boot(page);
  await setSongIds(page, { 'demo-004': SUNO_ID });
  await searchOne(page, 'Harbor Lights');
  await page.getByTestId('track-row').first().getByTestId('row-more').click();
  const item = page.getByTestId('menu-open-suno');
  await expect(item).toBeVisible();
  if (test.info().project.use.hasTouch) {
    const box = await item.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(38);
  }
  const popupPromise = context.waitForEvent('page');
  if (test.info().project.use.hasTouch) await item.tap();
  else await item.click();
  const popup = await popupPromise;
  await expect(popup).toHaveURL(SUNO_URL);
  await expect(page.getByTestId('track-menu')).toHaveCount(0);
  expect(await page.evaluate(() => window.visualViewport ? window.visualViewport.scale : 1)).toBe(1);
  await popup.close();
});
