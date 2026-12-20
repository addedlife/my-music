import { test, expect } from '@playwright/test';

// Yosef's phone: Android Chrome installed app, 686x1058 CSS px at 1.75x.
test.use({ viewport: { width: 686, height: 1058 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1.75 });

const LONG = 'Averyveryveryverylongunbrokentitlewithnospacesatalltomakeitoverflowhorizontally_' + 'x'.repeat(120);

test('Library rows show the short source, on one line, with no sideways overflow', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.evaluate((LONG) => {
    const c = window.__dmp; const raw = c.store.rawIndex;
    const models = ['Suno 4.5 (chirp-auk / SG Fusion)', 'Suno 4.5+ (chirp-bluejay / SG FusionPlus)', ''];
    const tracks = raw.tracks.map((t, i) => ({ ...t, model: models[i % 3], ...(i % 2 === 0 ? { title: LONG + i } : {}) }));
    c.store.setIndex({ ...raw, tracks }, c.store.extraTracks);
  }, LONG);
  await page.waitForTimeout(300);
  const subs = await page.locator('[data-testid=track-row] .row-sub-main').allInnerTexts();
  expect(subs.length).toBeGreaterThan(3);
  expect(subs.some((s) => s.startsWith('Suno 4.5 (via SG Fusion)'))).toBe(true);
  expect(subs.some((s) => s.startsWith('Suno 4.5+ (via SG FusionPlus)'))).toBe(true);
  expect(subs.some((s) => s.includes('chirp'))).toBe(false);
  expect(subs.some((s) => /^\s*·/.test(s) || s.trim() === '')).toBe(false); // a song with no model shows just its archive, no stray dot
  // one line with ellipsis
  const st = await page.locator('[data-testid=track-row] .row-sub-main').first().evaluate((e) => { const c = getComputedStyle(e); return { ws: c.whiteSpace, to: c.textOverflow, h: e.getBoundingClientRect().height, lh: parseFloat(c.lineHeight) || 16 }; });
  expect(st.ws).toBe('nowrap'); expect(st.to).toBe('ellipsis');
  // start a song so the mini player is there, then check nothing overflows sideways
  await page.evaluate(() => { const c = window.__dmp; c.engine.playList(c.store.tracks.map((t) => t.fileId), 0, { shuffle: false }); });
  await page.waitForTimeout(500);
  const w = await page.evaluate(() => { const s = document.scrollingElement; const a = document.querySelector('.app'); return { sw: s.scrollWidth, cw: s.clientWidth, asw: a.scrollWidth, acw: a.clientWidth }; });
  expect(w.sw).toBeLessThanOrEqual(w.cw); expect(w.asw).toBeLessThanOrEqual(w.acw);
});
