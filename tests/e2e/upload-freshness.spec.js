import { test, expect } from '@playwright/test';
import { FakeDrive, buildMp3 } from './fakeDrive.js';

async function bootDemo(page) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}

test('just-added dot uses Drive createdTime even when Suno created is months old', async ({ page }) => {
  const d = new FakeDrive();
  const old = buildMp3({ title: 'Old Index', color: [20, 20, 20] });
  const fresh = buildMp3({ title: 'Fresh Export', color: [200, 80, 40] });
  d.put('idx-old', 'idx-old.mp3', old, { createdTime: '2026-06-01T12:00:00.000Z' });
  d.addToIndex('idx-old', 'Old Index Song', old.length, 0);
  const uploaded = new Date().toISOString();
  d.put('live-suno-1', 'live-suno-1.mp3', fresh, { createdTime: uploaded });
  d.setExtra({
    version: 1,
    tracks: [{
      fileId: 'live-suno-1',
      title: 'Fresh Suno Export',
      created: '2026-11-01 07:25',
      durationSec: 120,
      durationText: '2:00',
      model: 'Suno 6-mini (chirp-goose)',
      archive: '2026-11',
      filename: 'live-suno-1.mp3',
    }],
    deleted: [],
  }, uploaded);
  await d.install(page);
  await page.goto('/');
  await expect(page.getByTestId('track-row').filter({ hasText: 'Fresh Suno Export' })).toBeVisible();
  const row = page.getByTestId('track-row').filter({ hasText: 'Fresh Suno Export' });
  await expect(row.getByTestId('just-added')).toBeVisible();
  await expect(page.getByTestId('track-row').filter({ hasText: 'Old Index Song' }).getByTestId('just-added')).toHaveCount(0);
});

test('track rows show a tiny uploaded Xm/Xh/Xd ago label @phone', async ({ page }) => {
  await bootDemo(page);
  const uploadedAt = new Date(Date.now() - 5 * 60e3).toISOString();
  await page.evaluate((uploadedAt) => {
    localStorage.setItem('dmp-mock-drive:library-extra', JSON.stringify({
      modifiedTime: uploadedAt,
      data: {
        version: 1,
        tracks: [
          { fileId: 'up-5m', title: 'Five Minute Upload', created: '2026-11-01 07:25', addedAt: uploadedAt, durationSec: 90, durationText: '1:30', archive: '2026-12', filename: 'up-5m.mp3' },
          { fileId: 'up-drive', title: 'Drive Time Upload', created: '2026-11-01 07:25', durationSec: 90, durationText: '1:30', archive: '2026-11', filename: 'up-drive.mp3' },
        ],
        deleted: [],
      },
    }));
  }, uploadedAt);
  await page.evaluate(async (uploadedAt) => {
    window.__dmp.adapter.created.set('up-drive', uploadedAt);
    await window.__dmp.sync.refreshLibrary();
  }, uploadedAt);
  const fresh = page.getByTestId('track-row').filter({ hasText: 'Five Minute Upload' });
  await expect(fresh).toBeVisible();
  await expect(fresh.getByTestId('uploaded-ago')).toHaveText('uploaded 5m ago');
  await expect(fresh.getByTestId('uploaded-ago')).toBeVisible();
  const clipped = await fresh.getByTestId('uploaded-ago').evaluate((el) => {
    const r = el.getBoundingClientRect();
    const p = (el.closest('.row-sub') || el.parentElement).getBoundingClientRect();
    return r.width < 8 || r.right > p.right + 1 || r.left < p.left - 1;
  });
  expect(clipped).toBe(false);
  await expect(page.getByTestId('track-row').filter({ hasText: 'Drive Time Upload' }).getByTestId('uploaded-ago')).toHaveText(/uploaded (4|5|6)m ago/);
  await page.evaluate(() => {
    const c = window.__dmp;
    c.store.setIndex(c.store.rawIndex, [...c.store.extraTracks, { fileId: 'up-none', title: 'No Upload Stamp', durationSec: 90, durationText: '1:30', filename: 'up-none.mp3' }]);
  });
  await expect(page.getByTestId('track-row').filter({ hasText: 'No Upload Stamp' }).getByTestId('uploaded-ago')).toHaveCount(0);

  const hours = new Date(Date.now() - 3 * 3600e3).toISOString();
  const days = new Date(Date.now() - 2 * 86400e3).toISOString();
  await page.evaluate(({ hours, days }) => {
    const raw = JSON.parse(localStorage.getItem('dmp-mock-drive:library-extra'));
    raw.data.tracks = [
      { fileId: 'up-3h', title: 'Three Hour Upload', addedAt: hours, durationSec: 90, durationText: '1:30', filename: 'up-3h.mp3' },
      { fileId: 'up-2d', title: 'Two Day Upload', addedAt: days, durationSec: 90, durationText: '1:30', filename: 'up-2d.mp3' },
    ];
    raw.modifiedTime = new Date().toISOString();
    localStorage.setItem('dmp-mock-drive:library-extra', JSON.stringify(raw));
  }, { hours, days });
  await page.evaluate(async () => { await window.__dmp.sync.refreshLibrary(); });
  await expect(page.getByTestId('track-row').filter({ hasText: 'Three Hour Upload' }).getByTestId('uploaded-ago')).toHaveText('uploaded 3h ago');
  await expect(page.getByTestId('track-row').filter({ hasText: 'Two Day Upload' }).getByTestId('uploaded-ago')).toHaveText('uploaded 2d ago');
});

test('download manager uses higher concurrency and live progress', async ({ page }) => {
  await bootDemo(page);
  await page.evaluate(() => { window.__dmp.adapter.latency = 350; });
  await page.getByTestId('tab-offline').click();
  await page.getByTestId('dl-all').click();
  await expect(page.getByTestId('dl-status')).toContainText('Downloading');
  await expect.poll(async () => page.evaluate(() => window.__dmp.downloads.concurrency)).toBe(6);
  await expect.poll(async () => page.evaluate(() => window.__dmp.downloads.active.size)).toBeGreaterThan(3);
  await expect.poll(async () => page.evaluate(() => window.__dmp.downloads.progress().fraction)).toBeGreaterThan(0);
  const mid = await page.evaluate(() => window.__dmp.downloads.progress());
  expect(mid.running).toBe(true);
  expect(mid.bytesReceived).toBeGreaterThan(0);
  await expect(page.getByTestId('offline-count')).toHaveText('30', { timeout: 20000 });
  await expect(page.getByTestId('dl-status')).toContainText('Finished');
});
