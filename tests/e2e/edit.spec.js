import { test, expect } from '@playwright/test';
import { readTags } from '../../src/edit/id3tag.js';
import { demoMp3 } from '../../src/drive/mockDriveAdapter.js';

let errors = [];
function watch(page) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
}
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });
const toastText = (page, re) => page.getByTestId('toast').filter({ hasText: re });

async function openEdit(page, title) {
  await page.getByTestId('search-input').fill(title); // the list is virtual: search brings the row into view
  await page.getByTestId('track-row').filter({ hasText: title }).first().locator('[data-act="more"]').click();
  await page.getByTestId('menu-edit').click();
  await expect(page.getByTestId('edit-sheet')).toBeVisible();
}

test('@phone edit song info from the row menu writes the MP3 tag and the index (demo Drive)', async ({ page }) => {
  watch(page);
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await openEdit(page, 'Harbor Lights');
  await expect(page.getByTestId('edit-title')).toHaveValue('Harbor Lights');
  await expect(page.getByTestId('edit-artist')).toHaveValue('Demo Artist'); // read from the file's own tag
  await page.getByTestId('edit-title').fill('Harbor Lights (Live) שִׁיר');
  await page.getByTestId('edit-artist').fill('New Singer');
  await page.locator('.ed-switch').click();
  await page.getByTestId('edit-save').click();
  await expect(toastText(page, 'Saved to Drive')).toBeVisible();
  await expect(page.getByTestId('track-row').filter({ hasText: 'Harbor Lights (Live) שִׁיר' })).toHaveCount(1);
  const r = await page.evaluate(() => { const a = window.__dmp.adapter; const id = a.uploads[0]; return { id, uploads: a.uploads.length, writes: a.indexWrites, bytes: Array.from(a.files.get(id)), entry: a.index.tracks.find((t) => t.fileId === id) }; });
  expect(r.uploads).toBe(1); expect(r.writes).toBe(1);
  const tags = readTags(new Uint8Array(r.bytes));
  expect(tags).toMatchObject({ title: 'Harbor Lights (Live) שִׁיר', artist: 'New Singer', albumArtist: 'New Singer', album: 'Demo Album' });
  expect(tags.txxx.Instrumental).toBe('Yes');
  expect(tags.txxx.Model).toBeTruthy(); expect(tags.cover).toBeTruthy(); expect(tags.year).toBe('2026');
  expect(r.entry).toMatchObject({ title: 'Harbor Lights (Live) שִׁיר', artist: 'New Singer', instrumental: true, size: r.bytes.length });
  expect(r.entry.album).toBeUndefined(); // untouched fields are not written
  // survives a reload (index came back from "Drive")
  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.getByTestId('search-input').fill('Harbor Lights (Live)'); // virtual list: bring the renamed row into view
  await expect(page.getByTestId('track-row').filter({ hasText: 'Harbor Lights (Live)' })).toHaveCount(1);
});

test('edit from Now Playing updates the player title and lyrics', async ({ page }) => {
  watch(page);
  await page.goto('/?demo=1');
  await page.getByTestId('track-row').filter({ hasText: 'Golden Hour' }).first().locator('.row-art').click();
  await expect(page.getByTestId('mini-title')).toHaveText('Golden Hour');
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); }); // repeat one: the 1.5s demo tone must not move on to the next song
  await page.getByTestId('mini-open').click();
  await page.getByTestId('np-more').click();
  await page.getByTestId('menu-edit').click();
  await page.getByTestId('edit-lyrics').fill('[Chorus]\nBrand new line');
  await page.getByTestId('edit-title').fill('Golden Hour II');
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('np-title')).toHaveText('Golden Hour II');
  await expect(page.getByTestId('lyrics')).toContainText('Brand new line');
  await expect(toastText(page, 'Saved to Drive')).toBeVisible();
});

test('needs permission first: edit waits on this device until editing is allowed', async ({ page }) => {
  watch(page);
  await page.goto('/?demo=1&noedit=1');
  await openEdit(page, 'River Song');
  await page.getByTestId('edit-title').fill('River Song (edited)');
  await page.evaluate(() => { window.__dmp.adapter.denyEdit = true; });
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('track-row').filter({ hasText: 'River Song (edited)' })).toHaveCount(1); // shows right away
  await expect(toastText(page, 'Allow editing')).toBeVisible();
  expect(await page.evaluate(() => window.__dmp.adapter.uploads.length)).toBe(0);
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('edits-status')).toContainText('1 song edit waiting');
  await page.evaluate(() => { window.__dmp.adapter.denyEdit = false; });
  await page.getByTestId('edits-allow').click();
  await expect(page.getByTestId('edits-status')).toContainText('All song edits are saved');
  expect(await page.evaluate(() => window.__dmp.adapter.uploads.length)).toBe(1);
});

test('offline edits queue and sync when back online; no-change save does nothing', async ({ page, context }) => {
  watch(page);
  await page.goto('/?demo=1');
  await openEdit(page, 'Open Road');
  await page.getByTestId('edit-save').click();
  await expect(toastText(page, 'No changes')).toBeVisible();
  await context.setOffline(true);
  await openEdit(page, 'Open Road');
  await page.getByTestId('edit-album').fill('Road Album');
  await page.getByTestId('edit-save').click();
  await expect(toastText(page, 'back online')).toBeVisible();
  expect(await page.evaluate(() => window.__dmp.edits.pending())).toBe(1);
  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => window.__dmp.edits.pending())).toBe(0);
  const album = await page.evaluate(() => window.__dmp.adapter.index.tracks.find((t) => t.title === 'Open Road').album);
  expect(album).toBe('Road Album');
});

// ---------- real Google adapter against a mocked Google (no network) ----------
const IDX = { version: 1, tracks: [
  { fileId: 'T1', songId: 's1', title: 'First Song', created: '2026-01-01 10:00', durationSec: 3, durationText: '0:03', model: 'M', style: 'Pop', lyrics: 'la', instrumental: false, archive: '2026-01', filename: '01_01 - First Song.mp3', size: 100 },
  { fileId: 'T2', songId: 's2', title: 'Second Song', created: '2026-01-02 10:00', durationSec: 3, durationText: '0:03', model: 'M', style: 'Rock', lyrics: '', instrumental: false, archive: '2026-01', filename: '01_02 - Second Song.mp3', size: 100 },
] };
async function fakeGoogle(page, log) {
  await page.addInitScript(() => {
    window.__scopes = [];
    window.google = { accounts: { oauth2: {
      initTokenClient: (cfg) => ({ requestAccessToken: () => { window.__scopes.push(cfg.scope); setTimeout(() => cfg.callback({ access_token: 'tok' + window.__scopes.length, expires_in: 3600, scope: cfg.scope }), 10); } }),
      revoke: () => {},
    } } };
  });
  await page.route('https://accounts.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  let index = JSON.parse(JSON.stringify(IDX)); let ver = 1;
  const audio = demoMp3(IDX.tracks[0]);
  await page.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request(); const u = new URL(req.url()); const q = u.searchParams.get('q') || '';
    log.push(req.method() + ' ' + u.pathname + (q ? ' q=' + q : '') + (u.searchParams.get('alt') ? ' alt' : ''));
    const json = (o) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(o) });
    if (req.method() === 'GET' && u.pathname === '/drive/v3/files') {
      if (q === "name = 'library-index.json' and trashed = false") return json({ files: [{ id: 'IDX-OLD', parents: ['FOLD-OLD'], modifiedTime: '2026-11-01T00:00:00Z' }, { id: 'IDX-NEW', parents: ['FOLD-NEW'], modifiedTime: '2026-12-10T00:00:00Z' }] });
      if (q.includes("'FOLD-NEW' in parents and name = 'library-index.json'")) return json({ files: [{ id: 'IDX-NEW', modifiedTime: '2026-12-10T00:00:0' + ver + 'Z', md5Checksum: 'v' + ver }] });
      return json({ files: [] });
    }
    if (u.pathname === '/drive/v3/files/FOLD-NEW') return json({ name: 'Newest Library' });
    if (u.pathname === '/drive/v3/files/FOLD-OLD') return json({ name: 'Old Library' });
    if (u.pathname === '/drive/v3/files/IDX-NEW') return json(index);
    if (u.pathname === '/drive/v3/files/T1' && req.method() === 'GET') {
      const range = req.headers()['range']; const m = range && /bytes=0-(\d+)/.exec(range);
      const body = Buffer.from(m ? audio.slice(0, Number(m[1]) + 1) : audio);
      return route.fulfill({ status: m ? 206 : 200, contentType: 'audio/mpeg', body });
    }
    if (u.pathname === '/upload/drive/v3/files/T1' && req.method() === 'PATCH') { log.uploaded = req.postDataBuffer(); return json({ id: 'T1', size: String(log.uploaded.length), md5Checksum: 'x', modifiedTime: '2026-12-13T00:00:00Z' }); }
    if (u.pathname === '/upload/drive/v3/files/IDX-NEW' && req.method() === 'PATCH') { index = JSON.parse(req.postData()); ver++; log.indexWrites = (log.indexWrites || 0) + 1; return json({ id: 'IDX-NEW', md5Checksum: 'v' + ver, modifiedTime: '2026-12-10T00:00:0' + ver + 'Z' }); }
    if (u.pathname.startsWith('/upload/drive/v3/files')) return json({ id: 'APPFILE', modifiedTime: '2026-12-13T00:00:00Z' });
    return json({});
  });
}

test('first edit asks Google for edit permission, then rewrites the file in place and the index', async ({ page }) => {
  watch(page);
  const log = [];
  await fakeGoogle(page, log);
  await page.addInitScript(() => localStorage.setItem('dmp:config', JSON.stringify({ clientId: 'test-client.apps.googleusercontent.com', folderId: 'FOLD-NEW' })));
  await page.goto('/');
  await page.getByTestId('reconnect').click();
  await expect(page.getByTestId('track-row')).toHaveCount(2);
  await openEdit(page, 'First Song');
  await expect(page.getByTestId('edit-artist')).toHaveValue('Demo Artist'); // from the file's tag via a small range read
  await page.getByTestId('edit-title').fill('First Song Renamed');
  await page.getByTestId('edit-save').click();
  await expect(toastText(page, 'Saved to Drive')).toBeVisible();
  const scopes = await page.evaluate(() => window.__scopes);
  expect(scopes.length).toBe(2);
  expect(scopes[1].split(' ')).toContain('https://www.googleapis.com/auth/drive');
  const tags = readTags(new Uint8Array(log.uploaded));
  expect(tags).toMatchObject({ title: 'First Song Renamed', artist: 'Demo Artist' });
  expect(tags.cover).toBeTruthy();
  expect(log.indexWrites).toBe(1);
  expect(log.filter((l) => l.startsWith('GET /drive/v3/files/IDX-NEW alt')).length).toBeGreaterThanOrEqual(2); // re-read before write
  await expect(page.getByTestId('track-row').filter({ hasText: 'First Song Renamed' })).toHaveCount(1);
  expect(await page.evaluate(() => localStorage.getItem('dmp:editScope'))).toBe('1');
});

test('double-tap a title in the list or in Now Playing opens Song Info', async ({ page }) => {
  watch(page);
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  const row = page.getByTestId('track-row').filter({ hasText: 'Harbor Lights' }).first();
  await row.locator('.row-title').click();   // one tap still plays
  await expect.poll(() => page.evaluate(() => window.__dmp.engine.isPlaying)).toBe(true);
  await expect(page.getByTestId('edit-sheet')).toHaveCount(0);
  await page.waitForTimeout(500);
  await row.locator('.row-title').dblclick();  // two quick taps: first one toggles the playing song, the second undoes it and edits
  await expect(page.getByTestId('edit-sheet')).toBeVisible();
  await expect(page.getByTestId('edit-title')).toHaveValue('Harbor Lights');
  expect(await page.evaluate(() => window.__dmp.engine.isPlaying)).toBe(true);   // still playing: the pair did not pause it
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('edit-sheet')).toHaveCount(0);
  // Now Playing
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('np-title')).toBeVisible();
  await page.getByTestId('np-title').click();
  await expect(page.getByTestId('edit-sheet')).toHaveCount(0);
  await page.waitForTimeout(500);
  await page.getByTestId('np-title').dblclick();
  await expect(page.getByTestId('edit-sheet')).toBeVisible();
  await page.getByTestId('edit-title').fill('Harbor Lights 2');
  await page.getByTestId('edit-save').click();
  await expect(page.getByTestId('np-title')).toHaveText('Harbor Lights 2');
});
