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
  for (const [tab, title] of [['playlists', 'Playlists'], ['metrics', 'Metrics'], ['offline', 'Offline & Sync'], ['library', 'Library']]) {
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
  await page.getByTestId('filter-model').selectOption({ index: 1 });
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
  await page.getByTestId('seek').fill('1.0');
  await page.waitForFunction(() => Math.abs(document.getElementById('dmp-audio').currentTime - 1.0) < 0.2);
  await page.evaluate(() => window.__dmp.engine.pause());
  await page.getByTestId('np-speed').click();
  await page.getByTestId('speed-1.5').click();
  await expect(page.getByTestId('np-speed')).toContainText('1.5×');
  expect(await page.evaluate(() => document.getElementById('dmp-audio').playbackRate)).toBe(1.5);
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
  await rows(page).first().getByTestId('row-remove').click();
  await expect(count(page)).toHaveText('1 song');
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

test('offline download, Offline filter, and Offline & Sync tab', async ({ page }) => {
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
  await expect(page.getByTestId('recent-list')).toContainText('Played');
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

test('google mode without setup shows onboarding (no network calls needed)', async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await expect(page.getByTestId('empty-setup')).toBeVisible();
  await page.getByTestId('empty-setup').click();
  await expect(page.getByTestId('setup-modal')).toBeVisible();
});
