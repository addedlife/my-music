// The real Google Drive adapter against a fake Drive: covers come from the ID3 header via Range reads, and a file replaced
// IN PLACE on Drive (same id, same size, only the bytes/cover changed) is noticed on sync without touching library-index.json.
import { test, expect } from '@playwright/test';
import { FakeDrive, buildMp3 } from './fakeDrive.js';

const RED = [220, 40, 40]; const BLUE = [40, 70, 220]; const GREEN = [40, 190, 90];
let errors = [];

async function setup(page, spec) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const d = new FakeDrive();
  spec.forEach(([id, color], i) => { const mp3 = buildMp3({ color, title: id }); d.put(id, id + '.mp3', mp3); d.addToIndex(id, 'Song ' + id, mp3.length, i); });
  await d.install(page);
  await page.goto('/');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  return d;
}
// the colour of the middle of a row's cover, once it is showing
const coverRgb = (page, id) => page.evaluate(async (fid) => {
  const img = document.querySelector('.art[data-fid="' + fid + '"] img.art-img'); if (!img || !img.complete || !img.naturalWidth) return null;
  const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d'); g.drawImage(img, 0, 0, 8, 8);
  return [...g.getImageData(4, 4, 1, 1).data].slice(0, 3);
}, id);
const near = (a, b) => a && a.every((v, i) => Math.abs(v - b[i]) < 40);
const syncNow = async (page) => { await page.getByTestId('tab-offline').click(); await page.getByTestId('sync-now').click(); await expect(page.getByTestId('sync-status')).toContainText('Up to date'); await page.getByTestId('tab-library').click(); };

test('covers are read from the ID3 header with small Range requests (lyrics before the picture, no full downloads)', async ({ page }) => {
  const d = await setup(page, [['f1', RED], ['f2', BLUE], ['f3', GREEN]]);
  await expect.poll(async () => near(await coverRgb(page, 'f1'), RED)).toBe(true);
  await expect.poll(async () => near(await coverRgb(page, 'f2'), BLUE)).toBe(true);
  await expect.poll(async () => near(await coverRgb(page, 'f3'), GREEN)).toBe(true);
  expect(d.fullDownloads).toEqual([]);                       // never downloaded a whole song just for its picture
  for (const id of ['f1', 'f2', 'f3']) {
    const rs = d.ranges.filter((r) => r.id === id);
    expect(rs.length, id).toBeGreaterThanOrEqual(1); expect(rs.length, id).toBeLessThanOrEqual(3);
    expect(Math.max(...rs.map((r) => r.b)), id).toBeLessThan(140000); // ~the tag, not the 300 KB of audio
  }
  expect(errors).toEqual([]);
});

test('a file replaced in place on Drive (same id, same size, new cover) updates its cover on sync; library-index.json is not touched', async ({ page }) => {
  const d = await setup(page, [['f1', RED], ['f2', BLUE]]);
  await expect.poll(async () => near(await coverRgb(page, 'f2'), BLUE)).toBe(true);
  const size = d.files.get('f2').bytes.length;
  d.put('f2', 'f2.mp3', buildMp3({ color: GREEN, title: 'f2' }));        // same id, same byte length, new cover
  expect(d.files.get('f2').bytes.length).toBe(size);
  const before = d.listCalls;
  await syncNow(page);
  await expect.poll(async () => near(await coverRgb(page, 'f2'), GREEN)).toBe(true);
  expect(near(await coverRgb(page, 'f1'), RED)).toBe(true);      // untouched songs keep their cached cover
  expect(d.listCalls - before).toBeLessThanOrEqual(5);                    // a sync is a handful of list calls, not one per song
  expect(errors).toEqual([]);
});

test('a song that had no cover gets one when art is inserted into its Drive file later', async ({ page }) => {
  const d = await setup(page, [['f1', RED], ['f2', null]]);
  await expect.poll(async () => near(await coverRgb(page, 'f1'), RED)).toBe(true);
  await expect(page.locator('.art[data-fid="f2"] img.art-img')).toHaveCount(0);
  d.put('f2', 'f2.mp3', buildMp3({ color: BLUE, title: 'f2' }));        // art embedded: bigger file, index still says the old size
  await syncNow(page);
  await expect.poll(async () => near(await coverRgb(page, 'f2'), BLUE)).toBe(true);
});

test('new version pill: appears when version.json is newer, shows notes, Update reloads', async ({ page }) => {
  await setup(page, [['f1', RED]]);
  await expect(page.getByTestId('version-label').first()).toContainText('v');
  await page.route('**/version.json*', (r) => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify({ version: '99.0.0', buildTime: '2030-01-01T00:00:00Z', minSafeVersion: '0.0.0', notes: ['Fixed a thing', 'Added another thing'] }) }));
  await page.getByTestId('tab-offline').click();
  await page.getByTestId('about-check').click();
  const pill = page.getByTestId('update-pill'); await expect(pill).toContainText('99.0.0');
  await page.getByTestId('update-notes-btn').click();
  await expect(page.getByTestId('update-notes')).toContainText('Fixed a thing');
  await page.getByTestId('update-dismiss').click(); await expect(pill).toHaveCount(0);
  await expect(page.locator('[data-ver-dot]:visible').first()).toBeVisible();                   // the dot stays after dismissing
  await page.getByTestId('about-whatsnew').click();
  await expect(page.getByTestId('wn-update')).toContainText('99.0.0');
  await page.unroute('**/version.json*');
  await Promise.all([page.waitForNavigation(), page.getByTestId('wn-update-btn').click()]);
  await expect(page.getByTestId('track-row').first()).toBeVisible();
});
