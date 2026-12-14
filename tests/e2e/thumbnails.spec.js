import { test, expect } from '@playwright/test';

let errors = [];
test.afterEach(() => { expect(errors, errors.join('\n')).toEqual([]); });
async function boot(page, url = '/?demo=1') {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(url);
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}
const thumbState = (page) => page.evaluate(() => { const a = window.__dmp.adapter; const m = a.thumbs || new Map(); return { writes: a.thumbWrites || 0, files: [...m.entries()].map(([id, t]) => ({ id, hash: t.hash, mime: t.mimeType, urlsafe: /^[A-Za-z0-9_-]+={0,2}$/.test(t.image), len: t.image.length, writes: t.writes })) }; });

test('@phone Drive thumbnails: set in the background for every song with a cover, marked, shown in Settings', async ({ page }) => {
  await boot(page);
  // demo: every fourth song has no cover (demo-004, 008, ... 028) = 7 songs
  await expect.poll(async () => (await thumbState(page)).files.length, { timeout: 20000 }).toBe(23);
  const s = await thumbState(page);
  expect(s.files.every((f) => f.urlsafe && f.len > 100 && /^image\/(jpeg|png)$/.test(f.mime))).toBe(true);
  expect(s.files.some((f) => f.id === 'demo-004')).toBe(false);
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('thumbs-status')).toContainText('Drive thumbnails Done 23/30 set');
  await expect(page.getByTestId('thumbs-status')).toContainText('7 skipped (no usable cover)');
  // idempotent: asking again writes nothing new
  const before = (await thumbState(page)).writes;
  await page.getByTestId('thumbs-now').click();
  await page.waitForTimeout(1500);
  expect((await thumbState(page)).writes).toBe(before);
});

test('Drive thumbnails: a cover changed on Drive gets a new thumbnail; a rate limit is retried', async ({ page }) => {
  await boot(page);
  await expect.poll(async () => (await thumbState(page)).files.length, { timeout: 20000 }).toBe(23);
  const h0 = (await thumbState(page)).files.find((f) => f.id === 'demo-001').hash;
  await page.evaluate(() => { window.__dmp.adapter.thumbFailNext = 1; window.__dmp.adapter.replaceContent('demo-001', { cover: 2 }); });
  await page.evaluate(() => window.__dmp.sync.fullSync());
  await expect.poll(async () => { const f = (await thumbState(page)).files.find((x) => x.id === 'demo-001'); return f && f.hash !== h0; }, { timeout: 20000 }).toBe(true);
  const f = (await thumbState(page)).files.find((x) => x.id === 'demo-001');
  expect(f.writes).toBe(2);
});

test('Drive thumbnails: without edit permission nothing is written; the button asks and then sets them', async ({ page }) => {
  await boot(page, '/?demo=1&noedit=1');
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('thumbs-status')).toContainText('need editing permission', { timeout: 15000 });
  expect((await thumbState(page)).writes).toBe(0);
  await page.getByTestId('thumbs-now').click();
  await expect.poll(async () => (await thumbState(page)).files.length, { timeout: 20000 }).toBe(23);
});
