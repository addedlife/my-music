import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

let errors = [];
async function boot(page, url = '/?demo=1') {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url);
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}
const rows = (page) => page.getByTestId('track-row');
const rowByTitle = (page, t) => rows(page).filter({ hasText: t });
const count = (page) => page.getByTestId('count');
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });

test('navigates all four tabs', async ({ page }) => {
  await boot(page);
  await expect(count(page)).toHaveText('30 songs');
  for (const [tab, title] of [['playlists', 'Playlists'], ['metrics', 'Metrics'], ['offline', 'Settings'], ['library', 'Library']]) {
    await page.getByTestId('tab-' + tab).click();
    await expect(page.getByTestId('view-' + tab).locator('h1')).toHaveText(title);
  }
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('search matches unvoweled Hebrew against nikud titles and lyrics', async ({ page }) => {
  await boot(page);
  const s = page.getByTestId('search-input');
  await s.fill('בדיקה');
  await expect(count(page)).toHaveText('1 song');
  await expect(rows(page).first()).toContainText('שִׁיר בְּדִיקָה');
  await s.fill('יחד נשיר');           // lyric line, unvoweled
  await expect(count(page)).toHaveText('30 songs');
  await s.fill('harbor');
  await expect(count(page)).toHaveText('1 song');
  await s.fill('zzzqqq');
  await expect(page.getByText('No matches')).toBeVisible();
  await page.getByTestId('clear-filters').click();
  await expect(count(page)).toHaveText('30 songs');
});

test('filters and sorting; Instrumental chip hidden when none are instrumental', async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId('pill-instrumental')).toHaveCount(0);
  await page.getByTestId('filters-btn').click();
  const modelOpts = page.getByTestId('filter-model-opt');
  await modelOpts.nth(0).click();
  await expect(count(page)).toHaveText('10 songs');
  await modelOpts.nth(1).click();
  await expect(count(page)).toHaveText('20 songs');
  await modelOpts.nth(1).click();
  await expect(count(page)).toHaveText('10 songs');
  await page.getByTestId('filter-archive').selectOption('2025-12');
  await expect(count(page)).not.toHaveText('10 songs');
  await page.getByTestId('filters-reset').click();
  await expect(count(page)).toHaveText('30 songs');
  await page.getByTestId('sort-btn').click();
  await page.getByTestId('sort-title').click();
  await expect(page.getByTestId('sort-label')).toHaveText('Title');
  const first = await rows(page).first().locator('.row-title').textContent();
  expect(first).toBe('Brave New Day');
  await page.getByTestId('sort-btn').click();
  await page.getByTestId('sort-duration').click();
  await expect(page.getByTestId('sort-label')).toHaveText('Duration');
  await page.getByTestId('pill-unplayed').click();
  await expect(count(page)).toHaveText('30 songs');
});

test('playback: play, seek, next/prev, speed, shuffle, repeat, play counting', async ({ page }) => {
  await boot(page);
  await page.getByTestId('sort-btn').click(); await page.getByTestId('sort-title').click();
  await rows(page).first().locator('.row-meta').click();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await expect(page.getByTestId('mini-title')).toHaveText('Brave New Day');
  await page.waitForFunction(() => !document.getElementById('dmp-audio').paused);
  await page.getByTestId('mini-toggle').click();
  await page.waitForFunction(() => document.getElementById('dmp-audio').paused);
  await page.getByTestId('mini-open').click();
  const np = page.getByTestId('now-playing');
  await expect(np).toBeVisible();
  await expect(page.getByTestId('time-dur')).toHaveText('0:01');
  // Speed while PLAYING (edge case 6: no pause workaround). Repeat-one keeps the 1.5s demo tone looping.
  await page.getByTestId('np-repeat').click(); await page.getByTestId('np-repeat').click();
  await expect(page.getByTestId('np-repeat')).toHaveAttribute('data-repeat', 'one');
  await page.getByTestId('np-toggle').click();
  await page.waitForFunction(() => !document.getElementById('dmp-audio').paused);
  await page.getByTestId('np-speed').click();
  await page.getByTestId('speed-1.5').click();
  await expect(page.getByTestId('np-speed')).toContainText('1.5×');
  expect(await page.evaluate(() => document.getElementById('dmp-audio').playbackRate)).toBe(1.5);
  expect(await page.evaluate(() => document.getElementById('dmp-audio').paused)).toBe(false);
  await page.getByTestId('np-toggle').click();
  await page.waitForFunction(() => document.getElementById('dmp-audio').paused);
  await page.getByTestId('np-repeat').click();
  await expect(page.getByTestId('np-repeat')).toHaveAttribute('data-repeat', 'off');
  await page.getByTestId('seek').fill('1.0');
  await page.waitForFunction(() => Math.abs(document.getElementById('dmp-audio').currentTime - 1.0) < 0.2);
  await page.getByTestId('np-next').click();
  await expect(page.getByTestId('np-title')).toHaveText('City of Gold');
  await page.getByTestId('np-prev').click();
  await expect(page.getByTestId('np-title')).toHaveText('Brave New Day');
  await page.getByTestId('np-shuffle').click();
  await expect(page.getByTestId('np-shuffle')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('np-shuffle').click();
  await expect(page.getByTestId('np-shuffle')).toHaveAttribute('aria-pressed', 'false');
  for (const mode of ['all', 'one', 'off']) { await page.getByTestId('np-repeat').click(); await expect(page.getByTestId('np-repeat')).toHaveAttribute('data-repeat', mode); }
  await page.getByTestId('np-sleep').click(); await page.getByTestId('sleep-15').click();
  await expect(page.getByTestId('np-sleep')).toContainText('15m');
  await page.getByTestId('np-sleep').click(); await page.getByTestId('sleep-off').click();
  await page.getByTestId('np-repeat').click(); // repeat all so it keeps playing
  if (await page.evaluate(() => document.getElementById('dmp-audio').paused)) await page.getByTestId('np-toggle').click();
  await page.waitForFunction(() => { const c = window.__dmp; return c.store.state.recentHistory.some((e) => e.type === 'play'); }, null, { timeout: 15000 });
  await page.getByTestId('panel-queue').click();
  await expect(page.getByTestId('queue-row').first()).toBeVisible();
  await page.getByTestId('panel-lyrics').click();
  await expect(page.getByTestId('lyrics').locator('p.lyr').first()).toHaveAttribute('dir', 'auto');
  await page.getByTestId('sheet-close').click();
  await expect(np).toBeHidden();
});

test('rating, heart and notes', async ({ page }) => {
  await boot(page);
  const row = rowByTitle(page, 'Harbor Lights');
  await page.getByTestId('search-input').fill('Harbor');
  await row.getByRole('radio', { name: 'Rate 5 stars' }).click();
  await expect(row.getByRole('radio', { name: 'Rate 5 stars' })).toHaveAttribute('aria-checked', 'true');
  await row.getByTestId('row-heart').click();
  await expect(row.getByTestId('row-heart')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('search-clear').click();
  await page.getByTestId('pill-liked').click();
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('pill-rated').click();
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().locator('.row-meta').click();
  await page.getByTestId('mini-toggle').click();
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('np-stars').getByRole('radio', { name: 'Rate 5 stars' })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('np-stars').getByRole('radio', { name: 'Rate 3 stars' }).click();
  await expect(page.getByTestId('np-stars').getByRole('radio', { name: 'Rate 3 stars' })).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('panel-notes').click();
  await page.getByTestId('notes').fill('Great for Friday night');
  await page.waitForTimeout(700);
  await page.getByTestId('sheet-close').click();
  await page.getByTestId('mini-open').click();
  await page.getByTestId('panel-notes').click();
  await expect(page.getByTestId('notes')).toHaveValue('Great for Friday night');
  await page.getByTestId('np-heart').click();
  await page.getByTestId('sheet-close').click();
  await expect(page.getByText('No matches')).toBeVisible(); // unliked & rated 3 now -> filtered out
});

test('playlists: create, add, rename, remove, delete and smart views', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Golden');
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().getByTestId('row-more').click();
  await page.getByTestId('menu-new-playlist').click();
  await page.getByTestId('prompt-input').fill('Shabbos Mix');
  await page.getByTestId('prompt-ok').click();
  await page.getByTestId('search-input').fill('River');
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().getByTestId('row-more').click();
  await page.getByTestId('menu-pl').filter({ hasText: 'Shabbos Mix' }).click();
  await rows(page).first().getByRole('radio', { name: 'Rate 4 stars' }).click();
  await page.getByTestId('tab-playlists').click();
  await expect(page.getByTestId('playlist-row')).toHaveCount(1);
  await expect(page.getByTestId('playlist-row')).toContainText('2 songs');
  await page.getByTestId('playlist-row').locator('.pl-open').click();
  await expect(page.getByTestId('view-title')).toHaveText('Shabbos Mix');
  await expect(count(page)).toHaveText('2 songs');
  await expect(rows(page).first().getByTestId('row-remove')).toHaveCount(0); // only in Edit mode
  await page.getByTestId('edit-playlist').click();
  await expect(rows(page).nth(0)).toContainText('Golden Hour');
  await rows(page).nth(0).getByTestId('row-down').click();
  await expect(rows(page).nth(0)).toContainText('River Song');
  await expect(rows(page).nth(0).getByTestId('row-up')).toBeDisabled();
  await rows(page).nth(1).getByTestId('row-up').click();
  await expect(rows(page).nth(0)).toContainText('Golden Hour');
  await rows(page).first().getByTestId('row-remove').click();
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('edit-playlist').click();
  await expect(page.getByTestId('edit-playlist')).toHaveText('Edit');
  await page.getByTestId('detail-more').click();
  await page.getByTestId('pl-rename').click();
  await page.getByTestId('prompt-input').fill('Motzei Shabbos');
  await page.getByTestId('prompt-ok').click();
  await expect(page.getByTestId('view-title')).toHaveText('Motzei Shabbos');
  await page.getByTestId('play-all').click();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  await page.getByTestId('back').click();
  await page.getByTestId('smart-top-rated').click();
  await expect(count(page)).toHaveText('1 song');
  await expect(rows(page).first()).toContainText('River Song');
  await page.getByTestId('back').click();
  await page.getByTestId('playlist-more').click();
  await page.getByTestId('pl-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('playlist-row')).toHaveCount(0);
  const tomb = await page.evaluate(() => Object.values(window.__dmp.store.state.playlists).filter((p) => p.deletedAt).length);
  expect(tomb).toBe(1);
  for (const id of ['most-played', 'recent', 'unplayed', 'liked', 'offline']) { await page.getByTestId('smart-' + id).click(); await expect(page.getByTestId('view-title')).toBeVisible(); await page.getByTestId('back').click(); }
});

test('offline download, Offline filter, and Settings tab', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Morning');
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().getByTestId('row-download').click();
  await expect(rows(page).first().getByTestId('row-offline')).toBeVisible();
  await page.getByTestId('search-clear').click();
  await page.getByTestId('pill-offline').click();
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('offline-count')).toHaveText('1');
  await page.getByTestId('dl-top').click();
  await page.getByTestId('dl-all').click();
  await expect(page.getByTestId('offline-count')).toHaveText('30', { timeout: 15000 });
  await page.getByTestId('sync-now').click();
  await expect(page.getByTestId('sync-status')).toContainText('Up to date');
  await page.getByTestId('sync-new').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Added 2 new songs' })).toBeVisible();
  await page.getByTestId('tab-library').click();
  await expect(count(page)).toHaveText('30 songs'); // offline filter still on; new ones not downloaded
  await page.getByTestId('pill-all').click();
  await expect(count(page)).toHaveText('32 songs');
  await page.getByTestId('tab-offline').click();
  await page.getByTestId('dl-clear').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('offline-count')).toHaveText('0');
});

test('metrics and CSV export', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Homeward');
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().getByRole('radio', { name: 'Rate 5 stars' }).click();
  await rows(page).first().locator('.row-meta').click();
  await page.waitForFunction(() => window.__dmp.store.state.recentHistory.some((e) => e.type === 'play'), null, { timeout: 15000 });
  await page.getByTestId('tab-metrics').click();
  await expect(page.getByTestId('stat-total-plays')).toContainText('1');
  await expect(page.getByTestId('stat-rated')).toContainText('avg 5.0');
  await expect(page.getByTestId('top-list')).toContainText('Homeward');
  await expect(page.getByTestId('recent-list')).toContainText('Homeward');
  await expect(page.getByText('By Model')).toHaveCount(0);
  await expect(page.getByText('By Archive')).toHaveCount(0);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-csv').click()]);
  expect(dl.suggestedFilename()).toMatch(/^listening-metrics-.*\.csv$/);
  const csv = readFileSync(await dl.path(), 'utf8');
  expect(csv).toContain('Title,Song ID,Archive,Model,Rating');
  expect(csv.split('\r\n')).toHaveLength(31);
});

test('export and import state JSON', async ({ page }, info) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Paper');
  await expect(count(page)).toHaveText('1 song');
  await rows(page).first().getByRole('radio', { name: 'Rate 4 stars' }).click();
  await page.getByTestId('tab-offline').click();
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export-state').click()]);
  const json = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  expect(json.tracks['demo-014'].rating).toBe(4);
  const imp = { schema: 1, tracks: { 'demo-002': { byDevice: { other: { plays: 7, skips: 0, listenSec: 600, lastPlayed: Date.now() } }, rating: 2, ratingUpdatedAt: Date.now(), liked: true, likedUpdatedAt: Date.now() } }, playlists: {}, recentHistory: [] };
  const p = info.outputPath('import.json');
  require_write(p, JSON.stringify(imp));
  await page.getByTestId('import-state').setInputFiles(p);
  await expect(page.getByTestId('toast').filter({ hasText: 'imported' })).toBeVisible();
  const s = await page.evaluate(() => ({ a: window.__dmp.store.stats('demo-002'), b: window.__dmp.store.stats('demo-014') }));
  expect(s.a.plays).toBe(7); expect(s.a.liked).toBe(true); expect(s.b.rating).toBe(4);
});
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
function require_write(p, c) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, c); }

test('setup modal and self-clearing #setup= hash', async ({ page }) => {
  await boot(page);
  await page.getByTestId('tab-offline').click();
  await page.getByTestId('open-setup').click();
  await expect(page.getByTestId('setup-modal')).toBeVisible();
  await page.getByTestId('setup-client').fill('test-client.apps.googleusercontent.com');
  await page.getByTestId('setup-folder').fill('TESTFOLDER123');
  await page.getByTestId('copy-link').click();
  await expect(page.getByTestId('setup-link')).toHaveValue(/#setup=/);
  const link = await page.getByTestId('setup-link').inputValue();
  expect(link).toContain('#setup=');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('setup-modal')).toBeHidden();
  await page.goto('/?demo=1&fresh=1' + link.slice(link.indexOf('#')));
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  const cfg = await page.evaluate(() => JSON.parse(localStorage.getItem('dmp:config')));
  expect(cfg).toEqual({ clientId: 'test-client.apps.googleusercontent.com', folderId: 'TESTFOLDER123' });
});

test('google mode shows one sign-in button, no setup instructions', async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('empty-signin')).toBeVisible();
  await expect(page.getByTestId('empty-signin')).toHaveText('Sign in with Google');
  await expect(page.getByTestId('empty-setup')).toHaveCount(0);
  expect(await page.evaluate(() => typeof window.__dmp)).toBe('undefined'); // edge case 8
});

test('search clear button only shows with text', async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId('search-clear')).toBeHidden();
  await page.getByTestId('search-input').fill('Harbor');
  await expect(page.getByTestId('search-clear')).toBeVisible();
  await page.getByTestId('search-clear').click();
  await expect(page.getByTestId('search-clear')).toBeHidden();
});

test('Download Library View says it uses the Library filters, and downloads just those (edge case 9)', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Harbor');
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('dl-filtered')).toHaveText('Download Library View (1)');
  await expect(page.getByTestId('dl-filtered-note')).toContainText('Harbor');
  await page.getByTestId('dl-filtered').click();
  await expect(page.getByTestId('offline-count')).toHaveText('1');
  await page.getByTestId('tab-library').click();
  await page.getByTestId('search-clear').click();
  await page.getByTestId('pill-liked').click();
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('dl-filtered')).toHaveText('Download Library View (0)');
  await expect(page.getByTestId('dl-filtered-note')).toContainText('Liked');
  // Library tab's own Download button saves exactly what is listed
  await page.getByTestId('tab-library').click();
  await page.getByTestId('pill-all').click();
  await page.getByTestId('search-input').fill('Golden');
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('download-view').click();
  await expect(rows(page).first().getByTestId('row-offline')).toBeVisible();
});

test('Sync New Files reaches a second device through library-extra.json (edge case 2)', async ({ page }) => {
  await boot(page);
  await page.getByTestId('tab-offline').click();
  await page.getByTestId('sync-new').click();
  await expect(page.getByTestId('toast').filter({ hasText: 'Added 2 new songs' })).toBeVisible();
  await page.waitForFunction(() => !!localStorage.getItem('dmp-mock-drive:library-extra'));
  // "Second device": same Drive (mock Drive lives in localStorage), but wipe this device's local database.
  await page.evaluate(() => new Promise((res) => { const r = indexedDB.deleteDatabase('dmp-demo'); r.onsuccess = r.onerror = r.onblocked = () => res(); }));
  await page.goto('/?demo=1&device=2');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(count(page)).toHaveText('32 songs');
});

test('listening time is wall time at 2x (edge case 4)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => { const e = window.__dmp.engine; e.setRate(2); e.cycleRepeat(); e.cycleRepeat(); }); // 2x, repeat one (demo tone is only 1.5s)
  await page.getByTestId('search-input').fill('Homeward');
  await expect(count(page)).toHaveText('1 song');
  await page.getByTestId('play-all').click();
  await page.getByTestId('mini-open').click();
  await page.waitForFunction(() => !document.getElementById('dmp-audio').paused);
  const t0 = Date.now();
  await page.waitForTimeout(4000);
  await page.getByTestId('np-toggle').click();
  const wall = (Date.now() - t0) / 1000;
  const sec = await page.evaluate(() => window.__dmp.store.stats('demo-030').listenSec);
  // wall time is ~4s; counting media time at 2x would give ~8s
  expect(sec).toBeGreaterThan(wall * 0.3); // the 1.5s demo tone loops, and each loop restart drops a tick
  expect(sec).toBeLessThan(wall * 1.25);
});

test('offline first launch works after one online visit (precache, edge case 7)', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'desktop', 'service worker check runs once');
  await boot(page);
  await page.waitForFunction(async () => { const r = await navigator.serviceWorker.ready; return !!r.active; }, null, { timeout: 15000 });
  await page.waitForFunction(async () => { const ks = await caches.keys(); if (!ks.length) return false; const c = await caches.open(ks[0]); const keys = await c.keys(); return keys.some((k) => /assets\/index-.*\.js$/.test(k.url)); }, null, { timeout: 15000 });
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await context.setOffline(false);
});

test('@phone touch targets are at least 40px and nothing overflows sideways', async ({ page }, info) => {
  test.skip(info.project.name === 'desktop', 'touch sizes only');
  await boot(page);
  await rows(page).first().locator('.row-meta').click();
  await expect(page.getByTestId('mini-player')).toBeVisible();
  const bad = await page.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, [role=radio], label.btn')) {
      const r = el.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      if (el.closest('.pills-q') && r.right > innerWidth) continue; // horizontally scrolling chip row
      if (el.matches('.star')) { if (r.height < 40 || r.width < 22) out.push('star ' + Math.round(r.width) + 'x' + Math.round(r.height)); continue; }
      if (r.width < 40 || r.height < 38) out.push((el.dataset.testid || el.getAttribute('aria-label') || el.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
      if (r.right > innerWidth + 1) out.push('overflow ' + (el.dataset.testid || el.className));
    }
    return [...new Set(out)];
  });
  expect(bad).toEqual([]);
});

test('@phone core flow on a phone: rate, like from menu, now playing, tabs', async ({ page }) => {
  await boot(page);
  await page.getByTestId('search-input').fill('Harbor');
  await expect(count(page)).toHaveText('1 song');
  const row = rows(page).first();
  await row.getByRole('radio', { name: 'Rate 4 stars' }).click();
  await expect(row.getByRole('radio', { name: 'Rate 4 stars' })).toHaveAttribute('aria-checked', 'true');
  await row.getByTestId('row-more').click();
  await page.getByTestId('menu-like').click();
  expect(await page.evaluate(() => window.__dmp.store.stats('demo-004').liked)).toBe(true);
  await row.locator('.row-meta').click();
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('now-playing')).toBeVisible();
  await page.getByTestId('np-speed').click();
  await page.getByTestId('speed-1.25').click();
  await expect(page.getByTestId('np-speed')).toContainText('1.25×');
  await page.getByTestId('sheet-close').click();
  for (const t of ['playlists', 'metrics', 'offline', 'library']) { await page.getByTestId('tab-' + t).click(); await expect(page.getByTestId('view-' + t)).toBeVisible(); }
});

// ---------- cover art (demo tracks carry generated test covers inside real ID3 tags; every 4th track has none) ----------
const hasArt = (n) => (n - 1) % 4 !== 3;
const rowArt = (page) => page.evaluate(() => [...document.querySelectorAll('.row')].map((r) => { const a = r.querySelector('.art'); const i = a && a.querySelector('img.art-img'); const b = a && a.getBoundingClientRect(); return { id: r.dataset.id, img: !!(i && i.complete && i.naturalWidth > 0), cls: a.classList.contains('has-img'), glyph: getComputedStyle(a.querySelector('.glyph')).opacity, w: Math.round(b.width), h: Math.round(b.height), vis: b.bottom > 0 && b.top < window.innerHeight }; }));
const artSettled = (page) => expect.poll(async () => { const rs = (await rowArt(page)).filter((r) => r.vis); return rs.length >= 5 && rs.filter((r) => r.img).length >= 3 && rs.every((r) => r.img === hasArt(Number(r.id.replace('demo-', '')))); }, { timeout: 10000 }).toBe(true);

test('cover art shows in list rows (lazy, deduped) and keeps the tile where a song has none', async ({ page }) => {
  await boot(page);
  await artSettled(page);
  const rowsArt = (await rowArt(page)).filter((r) => r.vis);
  for (const r of rowsArt) {
    const n = Number(r.id.replace('demo-', ''));
    if (hasArt(n)) { expect(r.cls, r.id).toBe(true); expect(r.glyph).toBe('0'); } else { expect(r.img, r.id).toBe(false); expect(r.cls).toBe(false); expect(r.glyph).toBe('1'); }
    expect([r.w, r.h]).toEqual([46, 46]); // no layout shift: the tile and the picture are the same box
  }
  // identical images are stored once (3 distinct demo covers), and each track maps to one of them
  const idb = await page.evaluate(() => new Promise((res) => { const o = indexedDB.open('dmp-demo'); o.onsuccess = () => { const db = o.result; const g = (s) => new Promise((r2) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => r2(q.result); }); Promise.all([g('artThumb'), g('artFull'), g('artMap')]).then(res); }; }));
  expect(idb[0]).toBe(3); expect(idb[1]).toBe(3); expect(idb[2]).toBeGreaterThanOrEqual(5);
  expect(await page.evaluate(() => window.__dmp.art.stats.remote)).toBeLessThan(30); // lazy: nothing beyond what scrolled into view
});

test('cover art in mini player, Now Playing and MediaSession (fallback to the app icon when none)', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => window.__dmp.engine.playList(['demo-002'], 0, { shuffle: false }));
  await expect(page.locator('#mini .art.has-img img')).toBeVisible();
  await page.getByTestId('mini-open').click();
  const big = page.locator('.np-art-wrap .art.xl');
  await expect(big.locator('img.art-img')).toBeVisible();
  await expect(big).toHaveClass(/has-img/);
  expect(await big.locator('img').evaluate((i) => i.complete && i.naturalWidth > 0)).toBe(true);
  const eq = await page.evaluate(() => !!document.querySelector('#mini .art .eq'));
  expect(eq).toBe(true); // playing bars still overlay the picture
  await expect.poll(() => page.evaluate(() => (navigator.mediaSession.metadata.artwork || []).map((a) => a.sizes + ' ' + a.src.slice(0, 15)).join('|')), { timeout: 10000 }).toBe('192x192 data:image/jpeg|512x512 data:image/jpeg');
  const dims = await page.evaluate(async () => { const out = []; for (const a of navigator.mediaSession.metadata.artwork) { const i = new Image(); i.src = a.src; await i.decode(); out.push(i.naturalWidth + 'x' + i.naturalHeight); } return out; });
  expect(dims).toEqual(['192x192', '512x512']);
  // a song without art: the app icon, and the generated tile in the player
  await page.getByTestId('sheet-close').click();
  await page.evaluate(() => window.__dmp.engine.playList(['demo-004'], 0, { shuffle: false }));
  await expect(page.getByTestId('mini-title')).toHaveText(/./);
  await page.waitForTimeout(600);
  expect(await page.evaluate(() => navigator.mediaSession.metadata.artwork.map((a) => a.src.split('/').pop()))).toEqual(['icon-192.png', 'icon-512.png']);
  expect(await page.evaluate(() => !!document.querySelector('#mini .art img'))).toBe(false);
});

test('cover art is remembered across reloads (no new range reads) and reads covers from a cached blob', async ({ page }) => {
  await boot(page);
  await artSettled(page);
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  // pictures are in the very first render: no flash of tiles, no network
  expect((await rowArt(page)).filter((r) => r.vis && r.img).length).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__dmp.adapter.rangeCalls || 0)).toBe(0);
  // extraction from a downloaded copy: same parser on a Blob (v2.3 and v2.4 tags)
  const res = await page.evaluate(async () => {
    const c = window.__dmp; const out = [];
    for (const id of ['demo-001', 'demo-003']) { const b = new Blob([await c.adapter.fetchRange(id, 0, 99999)]); const x = await c.art.extractFromBlob(b); out.push([x.mime, x.bytes > 100, x.hash === c.art.hashFor(c.store.byId.get(id)) || c.art.hashFor(c.store.byId.get(id)) === null]); }
    return out;
  });
  expect(res).toEqual([['image/png', true, true], ['image/png', true, true]]);
});

test('@phone cover art keeps the 46px tiles and the mini player layout on a phone', async ({ page }) => {
  await boot(page);
  await artSettled(page);
  for (const r of await rowArt(page)) expect([r.w, r.h]).toEqual([46, 46]);
  await page.evaluate(() => window.__dmp.engine.playList(['demo-001'], 0, { shuffle: false }));
  await expect(page.locator('#mini .art.has-img img')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

// ---------- new Metrics screen ----------
async function seedListening(page) {
  await page.evaluate(() => {
    const c = window.__dmp; const now = Date.now(); const D = 86400000;
    const st = { schema: 1, tracks: {}, playlists: {}, recentHistory: [], updatedAt: now };
    const ids = c.store.tracks.map((t) => t.fileId);
    const ev = (id, type, ago, sec) => { const d = st.tracks[id] = st.tracks[id] || { byDevice: { d1: { plays: 0, skips: 0, listenSec: 0, lastPlayed: 0 } }, rating: 0, ratingUpdatedAt: 0, liked: false, likedUpdatedAt: 0, notes: '', notesUpdatedAt: 0 }; const x = d.byDevice.d1; if (type === 'play') { x.plays++; x.lastPlayed = Math.max(x.lastPlayed, now - ago); } else x.skips++; x.listenSec += sec; st.recentHistory.push({ id: id + ':' + ago + ':' + type, trackId: id, deviceId: 'd1', type, at: now - ago, listenSec: sec }); };
    for (let i = 0; i < 4; i++) ev(ids[0], 'play', (i + 1) * 3600000, 180);       // 4 plays this week
    for (let i = 0; i < 2; i++) ev(ids[1], 'play', (8 + i) * D, 200);            // 2 plays last week
    for (let i = 0; i < 3; i++) ev(ids[2], 'skip', (i + 1) * 7200000, 15);       // 3 skips, never played
    ev(ids[3], 'play', 2 * D, 240); ev(ids[3], 'skip', 3 * D, 20);
    st.tracks[ids[0]].rating = 5; st.tracks[ids[1]].rating = 4;
    st.recentHistory.sort((a, b) => b.at - a.at);
    c.store.replaceState(st); c.rerender();
  });
}

test('metrics: useful listening insights replace By model / By archive; rows are tappable', async ({ page }) => {
  await boot(page);
  await seedListening(page);
  await page.getByTestId('tab-metrics').click();
  for (const k of ['time', 'rising', 'played', 'skipped', 'never', 'ratings', 'recent']) await expect(page.getByTestId('m-' + k)).toBeVisible();
  await expect(page.getByText('By Model')).toHaveCount(0);
  await expect(page.getByText('By Archive')).toHaveCount(0);
  await expect(page.getByTestId('week-time')).toHaveText('17m');   // 4x180 + 3x15 + 240 + 20 = 1025s
  await expect(page.getByTestId('week-delta')).toContainText('↑ 156% vs last week'); // last week: 2x200s
  await expect(page.getByTestId('month-time')).toHaveText('24m');
  await expect(page.locator('[data-testid=spark] i')).toHaveCount(14);
  const titles = await page.evaluate(() => window.__dmp.store.tracks.slice(0, 4).map((t) => t.title));
  await expect(page.locator('[data-testid=m-rising] .m-row').first()).toContainText(titles[0]);
  await expect(page.locator('[data-testid=m-rising] .m-row').first()).toContainText('4 plays');
  await expect(page.locator('[data-testid=top-list] .m-row').first()).toContainText(titles[0]);
  await expect(page.locator('[data-testid=m-skipped] .m-row').first()).toContainText(titles[2]);
  await expect(page.locator('[data-testid=m-skipped] .m-row').first()).toContainText('3 skips · 100%');
  await expect(page.getByTestId('never-count')).toHaveText('27');
  await expect(page.getByTestId('chip-toprated')).toContainText('2');
  await expect(page.getByTestId('chip-unrated')).toContainText('28');
  await expect(page.locator('[data-testid=recent-list] .m-row').first()).toContainText(titles[0]);
  // tap a song row: it plays
  await page.locator('[data-testid=top-list] .m-row').nth(1).click();
  await expect(page.getByTestId('mini-title')).toHaveText(titles[1]);
  // "See all" opens the full list; tapping a song plays it and closes the list
  await page.getByTestId('all-never').click();
  const all = page.getByTestId('metric-list');
  await expect(all.locator('.m-row')).toHaveCount(27);
  await all.locator('.m-row').nth(2).click();
  await expect(all).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.__dmp.engine.queue.length)).toBe(27);
  // Shuffle the unplayed ones
  await page.getByTestId('play-never').click();
  const q = await page.evaluate(() => { const e = window.__dmp.engine; return e.queue.slice(); });
  expect(q).toHaveLength(27);
  expect(q).not.toContain(await page.evaluate(() => window.__dmp.store.tracks[0].fileId));
});

test('@phone metrics screen fits a phone: no sideways overflow, tappable rows are at least 40px tall', async ({ page }) => {
  await boot(page);
  await seedListening(page);
  await page.getByTestId('tab-metrics').click();
  await expect(page.getByTestId('m-time')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const small = await page.evaluate(() => [...document.querySelectorAll('[data-testid=view-metrics] .m-row, [data-testid=view-metrics] .see-all, [data-testid=view-metrics] .chip, [data-testid=play-never]')].filter((e) => e.getBoundingClientRect().height < 38).length);
  expect(small).toBe(0);
});

// ---------- Drive files replaced in place (same fileId): offline copies must follow ----------
const pinnedRec = (page, id) => page.evaluate((fid) => new Promise((res) => { const o = indexedDB.open('dmp-demo'); o.onsuccess = () => { const q = o.result.transaction('audioBlobs').objectStore('audioBlobs').get(fid); q.onsuccess = () => res(q.result ? { srcSize: q.result.srcSize, srcMod: q.result.srcMod } : null); }; }), id);

test('a replaced Drive file is noticed: stale offline copy refreshes on next play, or quietly on its own', async ({ page }) => {
  await boot(page);
  const base = await page.evaluate(() => window.__dmp.store.byId.get('demo-002').size);
  await page.evaluate(() => window.__dmp.downloads.enqueue(['demo-002']));
  await expect.poll(() => page.evaluate(() => window.__dmp.store.offline.has('demo-002'))).toBe(true);
  expect((await pinnedRec(page, 'demo-002')).srcSize).toBe(base);

  // 1) auto-refresh off (e.g. cellular): the new index is picked up, the copy is flagged stale and refreshed when the song is next played
  await page.evaluate(async () => { const c = window.__dmp; c.offlinePolicy.auto = false; c.adapter.bumpFile('demo-002'); await c.sync.syncNow(); });
  await expect.poll(() => page.evaluate(() => window.__dmp.store.byId.get('demo-002').size)).toBe(base + 777); // new library index was loaded
  await expect.poll(() => page.evaluate(() => window.__dmp.store.stale.has('demo-002'))).toBe(true);
  expect((await pinnedRec(page, 'demo-002')).srcSize).toBe(base); // untouched until played
  await page.evaluate(() => window.__dmp.engine.playList(['demo-002'], 0, { shuffle: false }));
  await expect.poll(async () => (await pinnedRec(page, 'demo-002')).srcSize).toBe(base + 777);
  expect(await page.evaluate(() => window.__dmp.store.stale.has('demo-002'))).toBe(false);

  // 2) auto-refresh on (Wi-Fi / desktop): re-downloaded in the background, no play needed
  await page.evaluate(async () => { const c = window.__dmp; c.engine.pause(); c.offlinePolicy.auto = true; c.adapter.bumpFile('demo-002'); await c.sync.syncNow(); });
  await expect.poll(async () => (await pinnedRec(page, 'demo-002')).srcSize, { timeout: 10000 }).toBe(base + 1554);
  expect(await page.evaluate(() => [window.__dmp.store.stale.size, window.__dmp.store.offline.has('demo-002')])).toEqual([0, true]);
});

test('side rail: a fast-scroll strip by default, A-Z letters under Title with a bubble', async ({ page }) => {
  await boot(page);
  const rail = page.getByTestId('az-rail'); const bubble = page.getByTestId('az-bubble');
  const scroller = page.getByTestId('view-scroller');
  await expect(rail).toBeVisible();
  await expect(rail).toHaveClass(/scrub/);                       // default sort is Newest: plain strip
  let box = await rail.boundingBox(); let x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height - 3); await page.mouse.down();
  await expect(bubble).toBeVisible();
  await expect(bubble).toHaveText(/^[A-Z][a-z]{2} \d{4}$/);       // month and year of the song under your finger
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await page.mouse.up(); await expect(bubble).toBeHidden();
  await page.getByTestId('sort-btn').click(); await page.getByTestId('sort-title').click();
  await expect(rail).not.toHaveClass(/scrub/);
  await expect(rail.locator('[data-l="#"]')).toBeVisible();
  await scroller.evaluate((el) => { el.scrollTop = 0; });
  box = await rail.boundingBox(); x = box.x + box.width / 2;
  await page.mouse.move(x, box.y + box.height - 3); await page.mouse.down();
  const last = await rail.locator('[data-l]').last().getAttribute('data-l');
  await expect(bubble).toHaveText(last);
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(300);
  await page.mouse.move(x, box.y + 3, { steps: 6 });
  await expect(bubble).toHaveText('#');
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(0);
  await page.mouse.up(); await expect(bubble).toBeHidden();
  await page.getByTestId('search-input').fill('harbor');
  await expect(rail).toBeHidden();                                // a short result list needs no rail
});
