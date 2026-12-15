import { test, expect } from '@playwright/test';

// Yosef's phone: Android Chrome installed app, 686x1058 CSS px at 1.75x. Long titles used to widen the whole screen
// off the left edge once a song was playing, with no way back.
test.use({ viewport: { width: 686, height: 1058 }, hasTouch: true, isMobile: true, deviceScaleFactor: 1.75 });

const LONG = 'Averyveryveryverylongunbrokentitlewithnospacesatalltomakeitoverflowhorizontally_' + 'x'.repeat(120);
async function loadLong(page, extra = {}) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.evaluate(({ LONG, extra }) => {
    const c = window.__dmp; const raw = c.store.rawIndex;
    const tracks = raw.tracks.map((t, i) => i % 3 === 0 ? { ...t, title: LONG + i, style: LONG, archive: 'A'.repeat(60), lyrics: '[Verse]\n' + LONG + '\n[' + 'stage direction '.repeat(12) + ']', ...extra } : i % 3 === 1 ? { ...t, title: 'שיר ארוך מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד מאוד' } : t);
    c.store.setIndex({ ...raw, tracks }, c.store.extraTracks);
  }, { LONG, extra });
  await page.waitForTimeout(300);
}
const widths = (page) => page.evaluate(() => { const s = document.scrollingElement; return { sw: s.scrollWidth, cw: s.clientWidth, app: document.querySelector('.app').scrollWidth, appCw: document.querySelector('.app').clientWidth, vw: innerWidth }; });
const play = (page) => page.evaluate(() => { const c = window.__dmp; c.engine.playList(c.store.tracks.map((t) => t.fileId), 0, { shuffle: false }); });

test('long titles never widen the screen: Library, mini player and Now Playing stay inside 686px', async ({ page }, info) => {
  await loadLong(page);
  let w = await widths(page); expect(w.sw).toBeLessThanOrEqual(w.cw); expect(w.app).toBeLessThanOrEqual(w.appCw);
  await play(page); await page.waitForTimeout(500);
  w = await widths(page); expect(w.sw, 'Library with a playing song').toBeLessThanOrEqual(w.cw); expect(w.app).toBeLessThanOrEqual(w.appCw);
  await page.screenshot({ path: process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/library-long-titles.png' : info.outputPath('library-long-titles.png') });
  for (const tab of ['playlists', 'metrics', 'offline', 'library']) { await page.getByTestId('tab-' + tab).click(); w = await widths(page); expect(w.sw, tab).toBeLessThanOrEqual(w.cw); expect(w.app, tab).toBeLessThanOrEqual(w.appCw); }
  await page.getByTestId('mini-open').click(); await page.waitForTimeout(600);
  for (const p of ['lyrics', 'queue', 'notes']) {
    await page.getByTestId('panel-' + p).click(); await page.waitForTimeout(200);
    const n = await page.evaluate(() => { const s = document.querySelector('.sheet-panel'); const g = document.querySelector('.np-grid'); return { sp: s.scrollWidth - s.clientWidth, grid: g.scrollWidth - g.clientWidth, doc: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth }; });
    expect(n.grid, p).toBeLessThanOrEqual(0); expect(n.doc, p).toBeLessThanOrEqual(0);
  }
  await page.screenshot({ path: process.env.SHOTS_DIR ? process.env.SHOTS_DIR + '/nowplaying-long-titles.png' : info.outputPath('nowplaying-long-titles.png') });
});

test('if anything ever shifts the view sideways, it snaps back to the left edge', async ({ page }) => {
  await loadLong(page); await play(page);
  // Force a wide child so there is something to scroll, then shove every box to the right like a focus jump would.
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'wide'; d.style.cssText = 'position:absolute;top:0;left:0;width:3000px;height:10px'; document.querySelector('.app').appendChild(d); });
  await page.evaluate(() => { for (const s of ['.app', '.main', 'body']) { const e = document.querySelector(s); e.scrollLeft = 300; } document.scrollingElement.scrollLeft = 300; });
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => ['.app', '.main', 'body'].map((s) => document.querySelector(s).scrollLeft).concat(document.scrollingElement.scrollLeft))).toEqual([0, 0, 0, 0]);
  await page.getByTestId('tab-metrics').click();
  expect(await page.evaluate(() => document.querySelector('.app').scrollLeft)).toBe(0);
});

test('Now Playing says where the song came from, with a fallback for songs without a model', async ({ page }) => {
  await loadLong(page, { model: 'Suno 4.5 (chirp-auk / SG Fusion)' });
  await page.evaluate(() => { const c = window.__dmp; const t = c.store.tracks.find((x) => x.model); c.engine.playList([t.fileId], 0, { shuffle: false }); });
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('np-source')).toHaveText('Suno 4.5 (chirp-auk, via SG Fusion)');
  await expect(page.getByTestId('np-source')).toContainText('chirp-auk');
  // a song with no model recorded
  await page.evaluate(() => { const c = window.__dmp; const t = c.store.tracks.find((x) => !x.model); if (t) c.engine.playList([t.fileId], 0, { shuffle: false }); });
  await page.evaluate(() => { const c = window.__dmp; const raw = c.store.rawIndex; c.store.setIndex({ ...raw, tracks: raw.tracks.map((t) => ({ ...t, model: '' })) }, c.store.extraTracks); const t = c.store.tracks[1]; c.engine.playList([t.fileId], 0, { shuffle: false }); });
  await expect(page.getByTestId('np-source')).toHaveText('Model not recorded');
});

test('the bug log button matches the other round buttons (same icon colour, not the red accent)', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('buglog-fab')).toBeAttached();
  const col = (sel) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).color);
  const fabIcon = await page.locator('.bl-fab-ic svg').evaluate((e) => getComputedStyle(e).color);
  expect(fabIcon).toBe(await col('[data-testid=theme-toggle]'));
  const acc = await page.evaluate(() => { const d = document.createElement('i'); d.style.color = getComputedStyle(document.documentElement).getPropertyValue('--acc'); document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; });
  expect(fabIcon).not.toBe(acc);
});
