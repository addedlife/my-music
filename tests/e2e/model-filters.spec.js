import { test, expect } from '@playwright/test';

let errors = [];
async function boot(page) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });
const count = (p) => p.getByTestId('count');
const songs = (n) => n + (n === 1 ? ' song' : ' songs');

// Give the demo library Suno-style models: known versions plus versionless "Suno unknown (chirp)" exports.
async function seedSuno(page) {
  await page.evaluate(() => {
    const c = window.__dmp; const raw = c.store.rawIndex;
    const tracks = raw.tracks.map((t, i) => {
      if (i < 3) return { ...t, model: 'Suno unknown (chirp)', title: 'Versionless ' + i + ' (Suno)', filename: 'Versionless ' + i + ' (Suno).mp3' };
      if (i < 8) return { ...t, model: 'Suno 6 (chirp-hawk)', title: t.title + ' (Suno v6)' };
      if (i < 12) return { ...t, model: 'Suno 6-mini (chirp-goose)', title: t.title + ' (Suno v6-mini)' };
      return { ...t, model: 'Suno 5.5 (chirp-fenix)', title: t.title + ' (Suno v5.5)' };
    });
    c.store.setIndex({ ...raw, tracks }, []);
  });
  await page.waitForTimeout(200);
}

test('Suno songs with no recorded version never show "Suno unknown"', async ({ page }) => {
  await boot(page);
  await seedSuno(page);
  // the list is virtualized, so check every song through the store, then the rendered rows of just these songs
  const all = await page.evaluate(() => window.__dmp.store.tracks.map((t) => t.title + ' | ' + t.model));
  expect(all.some((s) => /unknown/i.test(s))).toBe(false);
  expect(all.filter((s) => s.endsWith('| Suno (version not recorded)')).length).toBe(3);
  await page.getByTestId('search-input').fill('Versionless');
  await expect(count(page)).toHaveText('3 songs');
  const subs = await page.locator('[data-testid=track-row] .row-sub').allInnerTexts();
  expect(subs.length).toBe(3);
  expect(subs.every((s) => s.startsWith('Suno (version not recorded)'))).toBe(true);
  const models = await page.evaluate(() => window.__dmp.store.models);
  expect(models).toContain('Suno (version not recorded)');
  expect(models.some((m) => /unknown/i.test(m))).toBe(false);
  await page.getByTestId('filters-btn').click();
  const opts = await page.getByTestId('filter-model-opt').allInnerTexts();
  expect(opts.join(' ')).not.toMatch(/unknown/i);
  expect(opts.join(' ')).toContain('Suno (version not recorded)');
  await page.getByTestId('filters-done').click();
  const row = page.getByTestId('track-row').filter({ hasText: 'Versionless 0' }).first();
  await row.locator('.row-art').click();
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('np-source')).toHaveText('Suno (version not recorded)');
  await page.keyboard.press('Escape');
});

test('Models picker selects any combination of models, with All to clear @phone', async ({ page }) => {
  await boot(page);
  await seedSuno(page);
  await expect(count(page)).toHaveText('30 songs');
  await page.getByTestId('filters-btn').click();
  const opt = (name) => page.locator('[data-testid=filter-model-opt]').filter({ has: page.locator('span', { hasText: new RegExp('^' + name.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '$') }) });
  await opt('Suno 6').click();
  await expect(opt('Suno 6')).toHaveAttribute('aria-pressed', 'true');
  await expect(count(page)).toHaveText('5 songs');
  await opt('Suno 6-mini').click();
  await expect(count(page)).toHaveText('9 songs');
  await opt('Suno (version not recorded)').click();
  await expect(count(page)).toHaveText('12 songs');
  await expect(page.getByTestId('filter-models-count')).toHaveText('3 selected');
  await opt('Suno 6').click();
  await expect(opt('Suno 6')).toHaveAttribute('aria-pressed', 'false');
  await expect(count(page)).toHaveText('7 songs');
  await page.getByTestId('filters-done').click();
  await page.getByTestId('search-input').fill('Versionless');
  await expect(count(page)).toHaveText('3 songs');
  await page.getByTestId('search-clear').click();
  await page.getByTestId('filters-btn').click();
  await page.getByTestId('filter-models-all').click();
  await expect(page.getByTestId('filter-models-count')).toHaveText('All');
  await expect(count(page)).toHaveText('30 songs');
});

test('Unrated pill lists songs without stars, played ones included, alongside model filter and sorting', async ({ page }) => {
  await boot(page);
  await seedSuno(page);
  await page.evaluate(() => {
    const a = window.__dmp.actions; a.rate('demo-001', 5); a.rate('demo-002', 3);
    window.__dmp.store.mutate((s) => { s.tracks['demo-003'] = { byDevice: { d1: { plays: 4, skips: 0, listenSec: 100, lastPlayed: Date.now() } }, rating: 0, ratingUpdatedAt: 0, liked: false, likedUpdatedAt: 0, notes: '', notesUpdatedAt: 0 }; });
  });
  await page.getByTestId('pill-rated').click();
  await page.getByTestId('pill-unrated').click();
  await expect(page.getByTestId('pill-unrated')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('pill-rated')).toHaveAttribute('aria-pressed', 'false');
  await expect(count(page)).toHaveText('28 songs');
  const list = await page.evaluate(() => window.__dmp.actions.currentFilteredIds());
  expect(list).toContain('demo-003');
  expect(list).not.toContain('demo-001'); expect(list).not.toContain('demo-002');
  await page.getByTestId('filters-btn').click();
  await page.getByTestId('filter-model-opt').filter({ hasText: 'Suno 6-mini' }).click();
  await page.getByTestId('filter-model-opt').filter({ hasText: 'version not recorded' }).click();
  await page.getByTestId('filters-done').click();
  const expected = await page.evaluate(() => window.__dmp.store.tracks.filter((t) => ['Suno 6-mini (chirp-goose)', 'Suno (version not recorded)'].includes(t.model) && !(window.__dmp.store.stats(t.fileId).rating > 0)).length);
  await expect(count(page)).toHaveText(songs(expected));
  await page.getByTestId('sort-btn').click();
  const titleSort = page.getByRole('menuitem', { name: 'Title' });
  if (await titleSort.count()) await titleSort.first().click(); else await page.keyboard.press('Escape');
  await expect(count(page)).toHaveText(songs(expected));
  await expect(page.getByTestId('pill-unrated')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('pill-all').click();
  await page.getByTestId('filters-btn').click();
  await page.getByTestId('filters-reset').click();
  await expect(count(page)).toHaveText('30 songs');
});
