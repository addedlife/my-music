import { test, expect } from '@playwright/test';

let errors = [];
async function boot(page) {
  errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
}
test.beforeEach(async ({ context }) => { await context.grantPermissions(['clipboard-read', 'clipboard-write']); });
test.afterEach(() => { const real = errors.filter((e) => !/status of 40[13]/.test(e)); expect(real, real.join('\n')).toEqual([]); });
const open = async (p) => { await p.getByTestId('buglog-fab').click(); await expect(p.getByTestId('buglog-panel')).toBeVisible(); };
const add = async (p, text) => { await p.getByTestId('buglog-text').fill(text); await p.getByTestId('buglog-add').click(); };
const clip = (p) => p.evaluate(() => navigator.clipboard.readText());
const catchMail = (p) => p.evaluate(() => { window.__mail = []; document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="mailto:"]'); if (a) { window.__mail.push(a.getAttribute('href')); e.preventDefault(); } }, true); });
const hookRoute = async (page, name, log) => page.route('https://' + name + '.test/**', async (route) => {
  const req = route.request(); if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,content-type', 'access-control-allow-methods': 'POST' } });
  log.push({ name, auth: req.headers()['authorization'] }); return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: '{}' });
});

test('several bot credentials can be saved, only the picked one is live, and Send uses just that one', async ({ page }) => {
  await boot(page);
  const log = []; await hookRoute(page, 'bot-a', log); await hookRoute(page, 'bot-b', log);
  await open(page); await add(page, 'Ticket for the live bot');
  await page.getByTestId('buglog-send-settings').click();
  await page.getByTestId('hook-name').fill('CodeGeek'); await page.getByTestId('hook-url').fill('https://bot-a.test/run'); await page.getByTestId('hook-key').fill('key-aaaa');
  await page.getByTestId('hook-add').click();
  await expect(page.getByTestId('hook-row')).toHaveCount(2);
  const second = page.getByTestId('hook-row').nth(1);
  await second.getByTestId('hook-name').fill('Backup bot'); await second.getByTestId('hook-url').fill('https://bot-b.test/run'); await second.getByTestId('hook-key').fill('key-bbbb');
  await expect(page.getByTestId('hook-live').first()).toBeChecked();
  await page.getByTestId('hook-live').nth(1).check();            // pick the second one as live
  await expect(page.getByTestId('hook-live').first()).not.toBeChecked(); // only ever one
  await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('Backup bot started on 1 ticket');
  expect(log).toEqual([{ name: 'bot-b', auth: 'Bearer key-bbbb' }]);
  // reopen: both are saved, keys are masked, the live pick is remembered
  await page.getByTestId('buglog-send-settings').click();
  await expect(page.getByTestId('hook-row')).toHaveCount(2);
  await expect(page.getByTestId('hook-live').nth(1)).toBeChecked();
  expect(await page.getByTestId('hook-key').first().getAttribute('placeholder')).toContain('aaaa');
  await expect(page.getByTestId('hook-modal')).not.toContainText('key-aaaa');
  // switch back to the first
  await page.getByTestId('hook-live').first().check(); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect.poll(() => log.length).toBe(2);
  expect(log[1]).toEqual({ name: 'bot-a', auth: 'Bearer key-aaaa' });
  // removing the live one hands "live" to the one that is left
  await page.getByTestId('buglog-send-settings').click();
  await page.getByTestId('hook-remove').first().click();
  await expect(page.getByTestId('hook-row')).toHaveCount(1); await expect(page.getByTestId('hook-live')).toBeChecked();
  await page.keyboard.press('Escape');
});

test('Muse live: Send also opens an email draft to the saved Muse address, with the ticket text, and copies it', async ({ page }) => {
  await boot(page); await catchMail(page);
  const log = []; await hookRoute(page, 'bot-a', log);
  await open(page); await add(page, 'Fix the shuffle thing'); await add(page, 'Second ticket here');
  await page.getByTestId('buglog-send-settings').click();
  // no address in the app: the field starts empty and Muse cannot be turned on without one
  await expect(page.getByTestId('muse-email')).toHaveValue('');
  await page.getByTestId('hook-url').fill('https://bot-a.test/run'); await page.getByTestId('hook-key').fill('key-aaaa');
  await page.getByTestId('muse-live').check(); await page.getByTestId('hook-save').click();
  await expect(page.getByTestId('toast').last()).toContainText('Muse email');
  await expect(page.getByTestId('hook-modal')).toBeVisible();
  await page.getByTestId('muse-email').fill('muse@example.test'); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('CodeGeek started on 2 tickets');
  await expect(page.locator('.bl-banner')).toContainText('email draft for Muse');
  expect(log).toHaveLength(1); // the bot still gets its webhook call
  const mail = await page.evaluate(() => window.__mail);
  expect(mail).toHaveLength(1);
  expect(mail[0].startsWith('mailto:muse@example.test?subject=')).toBe(true);
  const body = decodeURIComponent(mail[0].split('&body=')[1]);
  expect(body).toContain('Fix the shuffle thing'); expect(body).toContain('Second ticket here');
  expect(await clip(page)).toContain('Fix the shuffle thing');
  // Muse off: no email, the webhook only
  await page.getByTestId('buglog-send-settings').click(); await page.getByTestId('muse-live').uncheck(); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect.poll(() => log.length).toBe(2);
  expect(await page.evaluate(() => window.__mail.length)).toBe(1);
  // the address is saved in this device's storage, never in the page code
  const src = await (await page.request.get('/')).text();
  expect(src).not.toContain('muse@example.test');
});

test('Muse live with no bot credential: Send is just the email draft', async ({ page }) => {
  await boot(page); await catchMail(page);
  await open(page); await add(page, 'Only email this');
  await page.getByTestId('buglog-send-settings').click();
  await page.getByTestId('muse-email').fill('muse@example.test'); await page.getByTestId('muse-live').check(); await page.getByTestId('hook-save').click();
  await page.getByTestId('buglog-send').click();
  await expect(page.locator('.bl-banner')).toContainText('email draft for Muse');
  expect(await page.evaluate(() => window.__mail.length)).toBe(1);
});

test('footer: Copy live tickets, View all tickets, Send. The old export menu is gone', async ({ page }) => {
  await boot(page);
  await open(page);
  await expect(page.getByTestId('buglog-copy')).toHaveText('Copy live tickets');
  await expect(page.getByTestId('buglog-history-open')).toHaveText('View all tickets');
  await expect(page.getByTestId('buglog-send')).toHaveText('Send');
  await expect(page.getByTestId('buglog-more')).toHaveCount(0);
  await add(page, 'Still open one');
  await page.getByTestId('buglog-copy').click();
  expect(await clip(page)).toContain('Still open one');
});

test('View all tickets lists open and resolved, searchable, and goes back', async ({ page }) => {
  await boot(page);
  await open(page); await add(page, 'Alpha is open'); await add(page, 'Bravo gets fixed');
  const row = page.getByTestId('buglog-row').filter({ hasText: 'Bravo gets fixed' });
  await row.locator('[data-testid=buglog-status]').click(); await page.getByText('Resolved', { exact: true }).last().click();
  await page.getByTestId('resolve-note').fill('Changed the bravo thing.'); await page.getByTestId('resolve-ok').click();
  await page.getByTestId('buglog-filter-unresolved').click();
  await expect(page.getByTestId('buglog-row')).toHaveCount(1); // the live list shows only the open one
  await page.getByTestId('buglog-history-open').click();
  await expect(page.getByTestId('buglog-history')).toBeVisible();
  await expect(page.getByTestId('buglog-history-row')).toHaveCount(2); // history shows both
  await expect(page.getByTestId('buglog-history-count')).toHaveText('1 open · 1 resolved');
  await page.getByTestId('buglog-hf-resolved').click();
  await expect(page.getByTestId('buglog-history-row')).toHaveCount(1);
  await expect(page.getByTestId('buglog-history-row')).toContainText('Bravo gets fixed');
  await expect(page.getByTestId('buglog-history-row')).toContainText('resolved ');
  await page.getByTestId('buglog-history-row').locator('[data-hact=toggle]').click();
  await expect(page.getByTestId('buglog-history-row')).toContainText('Changed the bravo thing.');
  await page.getByTestId('buglog-hf-all').click();
  await page.getByTestId('buglog-history-search').fill('alpha');
  await expect(page.getByTestId('buglog-history-row')).toHaveCount(1);
  await page.getByTestId('buglog-history-search').fill('nothing like this');
  await expect(page.getByTestId('buglog-history-empty')).toBeVisible();
  const sw = await page.evaluate(() => document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth);
  expect(sw).toBe(true);
  await page.getByTestId('buglog-history-close').click();
  await expect(page.getByTestId('buglog-history')).toBeHidden();
  await expect(page.getByTestId('buglog-panel')).toBeVisible();
});
