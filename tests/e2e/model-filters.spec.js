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

async function modelRows(page) {
  return page.getByTestId('filter-model-opt').evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    const check = el.querySelector('.model-check');
    const cr = check ? check.getBoundingClientRect() : null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height, checkW: cr ? cr.width : 0, checkH: cr ? cr.height : 0 };
  }));
}

async function expectVerticalModelList(page) {
  const picker = page.getByTestId('filter-model');
  await expect(picker).toBeVisible();
  const pickerBox = await picker.boundingBox();
  expect(pickerBox).toBeTruthy();
  const rows = await modelRows(page);
  expect(rows.length).toBeGreaterThan(1);
  for (let i = 0; i < rows.length; i++) {
    expect(rows[i].checkW).toBeGreaterThanOrEqual(16);
    expect(rows[i].checkH).toBeGreaterThanOrEqual(16);
    expect(rows[i].width).toBeGreaterThan(pickerBox.width * 0.85);
    if (i === 0) continue;
    expect(rows[i].top).toBeGreaterThanOrEqual(rows[i - 1].bottom - 1);
    expect(Math.abs(rows[i].left - rows[0].left)).toBeLessThan(2);
  }
}

test('Models picker is a vertical multi-select list @phone', async ({ page }) => {
  await boot(page);
  await seedSuno(page);
  await page.getByTestId('filters-btn').click();
  await expectVerticalModelList(page);
  const pop = page.getByTestId('filters-pop');
  await expect(pop).toHaveClass(/in/);
  const popBox = await pop.boundingBox();
  const vp = page.viewportSize();
  expect(popBox).toBeTruthy();
  expect(popBox.y).toBeGreaterThanOrEqual(0);
  expect(popBox.y + popBox.height).toBeLessThanOrEqual(vp.height + 1);
  expect(popBox.x).toBeGreaterThanOrEqual(0);
  expect(popBox.x + popBox.width).toBeLessThanOrEqual(vp.width + 1);
  const heading = pop.getByRole('heading', { name: 'Filters' });
  const headingBox = await heading.boundingBox();
  expect(headingBox.x).toBeGreaterThanOrEqual(popBox.x);
  expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(popBox.x + popBox.width + 1);
  const modelsHead = pop.locator('.fp-model-head');
  const modelsBox = await modelsHead.boundingBox();
  expect(modelsBox.x).toBeGreaterThanOrEqual(popBox.x);
  expect(modelsBox.x + modelsBox.width).toBeLessThanOrEqual(popBox.x + popBox.width + 1);
});

test('Models list scrolls when there are many models @phone', async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const c = window.__dmp; const raw = c.store.rawIndex;
    const tracks = raw.tracks.map((t, i) => ({ ...t, model: 'Suno ' + (i + 1) + ' (chirp-' + i + ')' }));
    c.store.setIndex({ ...raw, tracks }, []);
  });
  await page.waitForTimeout(200);
  await page.getByTestId('filters-btn').click();
  const picker = page.getByTestId('filter-model');
  const metrics = await picker.evaluate((el) => ({ scrollHeight: el.scrollHeight, clientHeight: el.clientHeight, maxHeight: getComputedStyle(el).maxHeight }));
  expect(metrics.clientHeight).toBeLessThan(metrics.scrollHeight);
  expect(metrics.clientHeight).toBeLessThanOrEqual(220);
  await expectVerticalModelList(page);
});

test('Models picker selects any combination of models, with All to clear @phone', async ({ page }) => {
  await boot(page);
  await seedSuno(page);
  await expect(count(page)).toHaveText('30 songs');
  await page.getByTestId('filters-btn').click();
  await expectVerticalModelList(page);
  const opt = (name) => page.locator('[data-testid=filter-model-opt]').filter({ has: page.locator('span', { hasText: new RegExp('^' + name.replace(/[.*+?^\${}()|[\]\\]/g, '\\$&') + '$') }) });
  await opt('Suno 6').click();
  await expect(opt('Suno 6')).toHaveAttribute('aria-pressed', 'true');
  await expect(opt('Suno 6')).toHaveAttribute('aria-checked', 'true');
  await expect(count(page)).toHaveText('5 songs');
  await opt('Suno 6-mini').click();
  await expect(count(page)).toHaveText('9 songs');
  await expect(page.getByTestId('filter-models-count')).toHaveText('2 selected');
  await opt('Suno 6').click();
  await expect(opt('Suno 6')).toHaveAttribute('aria-pressed', 'false');
  await expect(opt('Suno 6')).toHaveAttribute('aria-checked', 'false');
  await expect(count(page)).toHaveText('4 songs');
  await opt('Suno 6').click();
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
  await opt('Suno 6').click();
  await opt('Suno 6-mini').click();
  await expect(count(page)).toHaveText('9 songs');
  await page.getByTestId('filters-reset').click();
  await expect(count(page)).toHaveText('30 songs');
  await page.getByTestId('filters-btn').click();
  await expect(page.getByTestId('filter-models-count')).toHaveText('All');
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
