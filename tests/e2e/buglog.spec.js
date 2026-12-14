import { test, expect } from '@playwright/test';

let errors = [];
async function boot(page, { play = true } = {}) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  if (play) { await page.getByTestId('track-row').nth(1).locator('.row-art').click(); await expect(page.getByTestId('mini-player')).toBeVisible(); }
}
test.beforeEach(async ({ context }) => { await context.grantPermissions(['clipboard-read', 'clipboard-write']); });
test.afterEach(() => { const real = errors.filter((e) => !/status of 401/.test(e)); expect(real, real.join('\n')).toEqual([]); }); // the 401 is the test's own mocked hook refusal
const fab = (p) => p.getByTestId('buglog-fab');
const open = async (p) => { await fab(p).click(); await expect(p.getByTestId('buglog-panel')).toBeVisible(); };
const add = async (p, text, type = 'bug') => { await p.getByTestId('buglog-type-' + type).click(); await p.getByTestId('buglog-text').fill(text); await p.getByTestId('buglog-add').click(); };
const clip = (p) => p.evaluate(() => navigator.clipboard.readText());
const overlap = (a, b) => !!a && !!b && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

test('@phone bug icon floats on every screen, clear of the player, nav and theme toggle in every corner', async ({ page }) => {
  await boot(page);
  const vp = page.viewportSize();
  for (const tab of ['library', 'playlists', 'metrics', 'offline']) {
    await page.getByTestId('tab-' + tab).click();
    await expect(fab(page)).toBeVisible();
    for (const corner of ['tr', 'tl', 'br', 'bl']) {
      await page.evaluate((c) => { localStorage.setItem('dmp:buglogCorner', c); window.dispatchEvent(new Event('resize')); }, corner);
      const f = await fab(page).boundingBox();
      expect(f.x).toBeGreaterThanOrEqual(0); expect(f.y).toBeGreaterThanOrEqual(0);
      expect(f.x + f.width).toBeLessThanOrEqual(vp.width); expect(f.y + f.height).toBeLessThanOrEqual(vp.height);
      for (const sel of ['mini-player', 'mini-toggle', 'mini-next', 'theme-toggle', 'tab-library', 'tab-offline']) {
        const el = page.getByTestId(sel); if (await el.count() && await el.first().isVisible()) expect(overlap(f, await el.first().boundingBox()), corner + ' overlaps ' + sel).toBe(false);
      }
    }
  }
  await page.evaluate(() => localStorage.removeItem('dmp:buglogCorner'));
  // above the Now Playing sheet too
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.getByTestId('mini-open').click();
  await expect(page.getByTestId('now-playing')).toBeVisible();
  await expect(fab(page)).toBeVisible();
  const f = await fab(page).boundingBox();
  const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest('[data-testid=buglog-fab]') !== null, [f.x + f.width / 2, f.y + f.height / 2]);
  expect(top).toBe(true);
});

test('one tap opens the sheet; entry auto-captures context; type, persistence, count badge', async ({ page }) => {
  await boot(page);
  await page.getByTestId('tab-playlists').click();
  await open(page);
  await expect(page.getByTestId('buglog-empty')).toBeVisible();
  await expect(page.getByTestId('buglog-ctx-sum')).toContainText('Playlists');
  await add(page, 'Skipping twice shows the wrong song on the lock screen', 'bug');
  await add(page, 'Add a shuffle-all button on the lock screen', 'idea');
  const rows = page.getByTestId('buglog-row');
  await expect(rows).toHaveCount(2);
  const stored = await page.evaluate(() => window.__dmp.buglog.store.bugs.map((b) => ({ type: b.type, status: b.status, ctx: b.context })));
  expect(stored.map((b) => b.type)).toEqual(['idea', 'bug']);
  const c = stored[1].ctx;
  expect(c.screen).toContain('Playlists'); expect(c.appVersion).toMatch(/^\d+\.\d+\.\d+$/);
  expect(c.viewport).toMatch(/^\d+x\d+$/); expect(c.track.title.length).toBeGreaterThan(0); expect(c.track.playing).toBeDefined();
  expect(Date.parse(c.capturedAt)).toBeGreaterThan(Date.now() - 60000);
  expect(JSON.stringify(c)).not.toMatch(/@|token|key/i);
  await expect(page.getByTestId('buglog-count')).toHaveText('2 open · 2 total');
  await page.getByTestId('buglog-close').click();
  await expect(fab(page)).toBeVisible();
  await expect(page.getByTestId('buglog-badge')).toHaveText('2');
  await page.reload(); await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(page.getByTestId('buglog-badge')).toHaveText('2'); // survived a reload (IndexedDB)
});

test('status menu, resolve needs a work note + verification, reply reopens, filters', async ({ page }) => {
  await boot(page, { play: false });
  await open(page);
  await add(page, 'Heart icon does nothing in the queue');
  await add(page, 'Wish: show total listening time');
  const row = page.getByTestId('buglog-row').first();
  await row.getByTestId('buglog-status').click();
  await page.locator('[data-v=paused]').click();
  await expect(row.getByTestId('buglog-status')).toHaveText('Paused');
  await page.getByTestId('buglog-filter-paused').click();
  await expect(page.getByTestId('buglog-row')).toHaveCount(1);
  await page.getByTestId('buglog-filter-paused').click();
  // resolve: empty note is refused
  await page.getByTestId('buglog-row').nth(1).getByTestId('buglog-status').click();
  await page.locator('[data-v=resolved]').click();
  await page.getByTestId('resolve-ok').click();
  await expect(page.getByTestId('resolve-modal').last()).toBeVisible(); // still asking
  await page.waitForTimeout(350); // first dialog finishes fading
  await page.getByTestId('resolve-note').fill('The heart now toggles in the queue.');
  await page.getByTestId('resolve-verify').selectOption('runtime');
  await page.getByTestId('resolve-ok').click();
  await page.getByTestId('buglog-filter-resolved').click();
  const done = page.getByTestId('buglog-row');
  await expect(done).toHaveCount(1); await expect(done.getByTestId('buglog-status')).toHaveText('Resolved');
  await done.locator('[data-act=toggle]').click();
  await expect(page.getByTestId('buglog-notes')).toContainText('verified: runtime');
  await page.getByTestId('buglog-note-text').fill('Still broken on the iPad.');
  await expect(page.getByTestId('buglog-note-add')).toHaveText('Reply & reopen');
  await page.getByTestId('buglog-note-add').click();
  await page.getByTestId('buglog-filter-unresolved').click();
  await expect(page.getByTestId('buglog-row')).toHaveCount(1);
  await page.getByTestId('buglog-filter-unresolved').click();
  await expect(page.getByTestId('buglog-count')).toHaveText('1 open · 2 total'.replace('1 open', '1 open'));
});

test('copy list carries ids, repo and context; Download/Copy brief; delete', async ({ page }) => {
  await boot(page);
  await open(page);
  await add(page, 'First problem');
  await page.getByTestId('buglog-copy').click();
  const t = await clip(page);
  const id = await page.evaluate(() => window.__dmp.buglog.store.bugs[0].id);
  expect(t).toContain('[' + id + ']'); expect(t).toContain('repo: addedlife/my-music'); expect(t).toContain('First problem'); expect(t).toContain('context:');
  await page.getByTestId('buglog-more').click();
  await page.getByText('Copy full run brief').click();
  const brief = await clip(page);
  expect(brief).toContain('PRIVATE MUSIC PLAYER'); expect(brief).toContain('id: ' + id);
  await page.getByTestId('buglog-row').first().locator('[data-act=toggle]').click();
  await page.getByTestId('buglog-delete').click();
  await page.getByTestId('confirm-ok').click();
  await expect(page.getByTestId('buglog-empty')).toBeVisible();
});

test('offline: entries queue locally, then merge into the Drive log when back online (bots can read it)', async ({ page, context }) => {
  await boot(page, { play: false });
  await page.evaluate(() => {
    window.__file = { bugs: [{ id: 'botTicket000000000001', text: 'filed elsewhere', type: 'bug', status: 'unresolved', createdAtMs: 1, updatedAtMs: 1, notes: [] }], deleted: {} };
    window.__writes = 0;
    window.__dmp.buglog.setRemote({ find: async () => ({ id: 'f1' }), read: async () => JSON.parse(JSON.stringify(window.__file)), write: async (o) => { window.__writes++; window.__file = JSON.parse(JSON.stringify(o)); } });
  });
  await context.setOffline(true);
  await open(page);
  await add(page, 'Typed with no signal');
  await expect(page.getByTestId('buglog-sync')).toContainText('waiting to sync');
  await context.setOffline(false);
  await page.evaluate(() => window.__dmp.buglog.sync());
  await expect(page.getByTestId('buglog-sync')).toContainText('Synced');
  const f = await page.evaluate(() => window.__file);
  expect(f.schema).toBe('my-music-buglog/1'); expect(f.repo).toBe('addedlife/my-music');
  expect(f.bugs.map((b) => b.text).sort()).toEqual(['Typed with no signal', 'filed elsewhere']);
  await expect(page.getByTestId('buglog-row')).toHaveCount(2); // the one filed elsewhere arrived here too
  // a bot closes a ticket in the Drive file; the next sync shows it
  await page.evaluate(() => { const b = window.__file.bugs.find((x) => x.text === 'filed elsewhere'); b.status = 'resolved'; b.updatedAtMs = Date.now() + 1000; b.notes.push({ at: new Date().toISOString(), atMs: Date.now() + 1000, text: 'Fixed in 2.2.0', verifiedBy: 'test' }); return window.__dmp.buglog.sync(); });
  await page.getByTestId('buglog-filter-resolved').click();
  await expect(page.getByTestId('buglog-row')).toHaveCount(1);
});

test('send to MusicMan: hook is runtime config, tagged my-music, falls back to a copied brief', async ({ page }) => {
  await boot(page, { play: false });
  const calls = [];
  let status = 200;
  await page.route('https://musicman-hook.test/**', async (route) => {
    const req = route.request();
    calls.push({ method: req.method(), auth: req.headers()['authorization'], body: req.postDataJSON() });
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'POST' } });
    return route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
  });
  await open(page);
  await add(page, 'Needs a fix from MusicMan');
  // no hook yet: the brief is copied instead
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('The MusicMan hook is not set up on this device');
  await expect(page.locator('.bl-banner')).toContainText('paste them again here');
  expect(await clip(page)).toContain('Needs a fix from MusicMan');
  // set the hook
  await page.getByTestId('buglog-more').click(); await page.getByTestId('buglog-hook').click();
  await page.getByTestId('hook-url').fill('http://insecure.test/x'); await page.getByTestId('hook-key').fill('super-secret-key-9999'); await page.getByTestId('hook-save').click();
  await expect(page.getByTestId('toast').last()).toContainText('https://'); // http is refused
  await page.getByTestId('hook-modal').waitFor({ state: 'detached' }).catch(() => {});
  await page.getByTestId('buglog-more').click(); await page.getByTestId('buglog-hook').click();
  await page.getByTestId('hook-url').fill('https://musicman-hook.test/run'); await page.getByTestId('hook-key').fill('super-secret-key-9999'); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('MusicMan started on 1 ticket');
  const post = calls.find((c) => c.method === 'POST');
  expect(post.auth).toBe('Bearer super-secret-key-9999');
  expect(post.body).toMatchObject({ source: 'my-music', repo: 'addedlife/my-music', count: 1, event: 'buglog.run' });
  expect(post.body.tickets[0].text).toBe('Needs a fix from MusicMan');
  expect(JSON.stringify(post.body)).not.toContain('super-secret');
  await expect(page.getByTestId('buglog-row').first().locator('.bl-sent').first()).toBeVisible();
  // send-now from the composer, then the box clears itself
  await page.getByTestId('buglog-sendnow').check();
  await add(page, 'Second, sent immediately');
  await expect.poll(() => calls.filter((c) => c.method === 'POST').length).toBe(2);
  await expect(page.getByTestId('buglog-sendnow')).not.toBeChecked();
  // a refusal copies the brief and says why in plain words
  status = 401;
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('refused the hook key');
  expect(await clip(page)).toContain('PRIVATE MUSIC PLAYER');
  // the key lives only in this device's storage: not in the page URL or visible text
  expect(page.url()).not.toContain('super-secret');
  expect(await page.locator('body').innerText()).not.toContain('super-secret');
});

test('send to MusicMan: reply the browser cannot read (no CORS header on the POST) counts as sent, with no retry', async ({ page }) => {
  await boot(page, { play: false });
  const posts = [];
  await page.route('https://musicman-hook.test/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'POST' } });
    posts.push(req.postDataJSON());
    return route.abort('failed'); // the server got it (recorded above) but the page can't read the reply: fetch rejects with a TypeError, exactly like a reply without Access-Control-Allow-Origin
  });
  await open(page);
  await add(page, 'Delivered but unreadable');
  await page.getByTestId('buglog-more').click(); await page.getByTestId('buglog-hook').click();
  await page.getByTestId('hook-url').fill('https://musicman-hook.test/run'); await page.getByTestId('hook-key').fill('k-9999'); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('Sent to MusicMan on 1 ticket');
  await expect(page.locator('.bl-banner')).not.toContainText('did not start');
  await expect(page.getByTestId('buglog-row').first().locator('.bl-sent').first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));   // the old code queued a retry here: a second run
  await page.waitForTimeout(600);
  expect(posts.length).toBe(1);
  errors = errors.filter((e) => !/ERR_FAILED/.test(e)); // the aborted reply is this test's own doing
});

test('screenshots attach, show a thumbnail, and are listed on the entry', async ({ page }) => {
  await boot(page, { play: false });
  await open(page);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await page.getByTestId('buglog-file').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: png });
  await expect(page.locator('.bl-thumb img')).toHaveCount(1);
  await add(page, 'See the screenshot');
  const row = page.getByTestId('buglog-row').first();
  await row.locator('[data-act=toggle]').click();
  await expect(row.locator('.bl-att')).toContainText('bug-shot-');
  await expect(row.locator('.bl-shot')).toBeVisible();
});

test('@phone sheet fits the phone and works with the keyboard-sized viewport', async ({ page }) => {
  await boot(page);
  await open(page);
  await page.waitForTimeout(500); // sheet slide-in
  const box = await page.getByTestId('buglog-panel').boundingBox();
  const vp = page.viewportSize();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 1); expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 1);
  await add(page, 'Phone entry');
  await expect(page.getByTestId('buglog-row')).toHaveCount(1);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sw).toBeLessThanOrEqual(vp.width);
  for (const sel of ['buglog-add', 'buglog-send', 'buglog-copy', 'buglog-close']) { const b = await page.getByTestId(sel).boundingBox(); expect(Math.min(b.width, b.height)).toBeGreaterThanOrEqual(34); }
});
