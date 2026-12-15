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

test('Unrated pill lists every song with no stars, played ones included, and clears with All', async ({ page }) => {
  await boot(page);
  await expect(page.getByTestId('pill-unrated')).toBeVisible();
  await page.evaluate(() => { const a = window.__dmp.actions; a.rate('demo-001', 5); a.rate('demo-002', 3); });
  // demo-003 is played (a play was counted) but never rated
  await page.evaluate(() => window.__dmp.store.mutate((s) => { s.tracks['demo-003'] = { byDevice: { d1: { plays: 4, skips: 0, listenSec: 100, lastPlayed: Date.now() } }, rating: 0, ratingUpdatedAt: 0, liked: false, likedUpdatedAt: 0, notes: '', notesUpdatedAt: 0 }; }));
  await page.getByTestId('pill-unrated').click();
  await expect(page.getByTestId('pill-unrated')).toHaveAttribute('aria-pressed', 'true');
  await expect(count(page)).toHaveText('28 songs');
  // 28 = every song but the two rated ones, so the played-but-unrated song is in the list (27 once Unplayed is added)
  const ids = await page.evaluate(() => window.__dmp.ui.library && [...document.querySelectorAll('[data-testid=track-row]')].map((r) => r.dataset.id));
  expect(ids).not.toContain('demo-001'); expect(ids).not.toContain('demo-002');
  // Unplayed + Unrated narrows further
  await page.getByTestId('pill-unplayed').click();
  await expect(count(page)).toHaveText('27 songs');
  await page.getByTestId('pill-all').click();
  await expect(count(page)).toHaveText('30 songs');
});

test('Previous returns to the song that really played before, in the Unplayed pick and with shuffle; >3 s restarts', async ({ page }) => {
  await boot(page);
  await page.getByTestId('pill-unplayed').click();
  const titleOf = () => page.getByTestId('mini-title').textContent();
  const rows = page.getByTestId('track-row');
  await rows.nth(2).locator('.row-art').click(); await expect(page.getByTestId('mini-player')).toBeVisible();
  const first = await titleOf();
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); }); // repeat one: the short demo tone must not move on alone
  await rows.nth(5).locator('.row-art').click();
  await expect.poll(titleOf).not.toBe(first);
  const second = await titleOf();
  await rows.nth(1).locator('.row-art').click();
  await expect.poll(titleOf).not.toBe(second);
  // Previous: back to the second song, then the first, though the list has been rebuilt each time
  await page.evaluate(() => { window.__dmp.engine.audio.currentTime = 0; window.__dmp.engine.prev(); });
  await expect.poll(titleOf).toBe(second);
  await page.evaluate(() => { window.__dmp.engine.audio.currentTime = 0; window.__dmp.engine.prev(); });
  await expect.poll(titleOf).toBe(first);
  // Next walks forward again over the same songs
  await page.evaluate(() => window.__dmp.engine.next());
  await expect.poll(titleOf).toBe(second);
  // more than 3 s in: Previous restarts the song instead of leaving it
  await page.evaluate(() => { window.__dmp.engine.audio.currentTime = 0; });
  const r = await page.evaluate(() => { const e = window.__dmp.engine; const id = e.currentId; Object.defineProperty(e.audio, 'currentTime', { configurable: true, get: () => 5, set: () => {} }); e.prev(); const same = e.currentId === id; delete e.audio.currentTime; return same; });
  expect(r).toBe(true);
  await expect.poll(titleOf).toBe(second);
  // shuffle on: it still goes back to what played
  await page.evaluate(() => window.__dmp.engine.toggleShuffle());
  await rows.nth(7).locator('.row-art').click();
  await expect.poll(titleOf).not.toBe(second);
  const third = await titleOf();
  await page.evaluate(() => { window.__dmp.engine.audio.currentTime = 0; window.__dmp.engine.prev(); });
  await expect.poll(titleOf).not.toBe(third);
});
