import { test, expect } from '@playwright/test';
import { FakeDrive, buildMp3 } from './fakeDrive.js';

const PROXY = 'https://us-central1-onetaskonly-app.cloudfunctions.net/musicmanAuth';
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

async function libraryDrive() {
  const d = new FakeDrive();
  const mp3 = buildMp3({ title: 'Proxy Song' });
  d.put('px1', 'px1.mp3', mp3);
  d.addToIndex('px1', 'Proxy Song', mp3.length, 0);
  return d;
}

async function mockProxy(page, handler) {
  await page.route(PROXY + '/**', async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    return handler(route, req);
  });
  await page.route(PROXY, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    return handler(route, req);
  });
}

function json(route, status, obj) {
  return route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(obj) });
}

test('#pair= hash saves the session, strips the URL, and loads the library', async ({ page }) => {
  const d = await libraryDrive();
  d.requireToken = 'paired-access';
  await d.install(page, { token: false });
  let tokenCalls = 0;
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token') && req.method() === 'POST') {
      tokenCalls += 1;
      expect(req.headers()['authorization']).toBe('Bearer pair-token-1');
      return json(route, 200, { access_token: 'paired-access', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.readonly' });
    }
    return json(route, 200, { ok: true });
  });
  await page.goto('/#pair=pair-token-1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(await page.evaluate(() => localStorage.getItem('dmp:proxySession'))).toBe('pair-token-1');
  expect(tokenCalls).toBeGreaterThan(0);
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('proxy-status')).toContainText('Connected — staying signed in automatically');
});

test('startup with a saved session silently refreshes through the proxy', async ({ page }) => {
  const d = await libraryDrive();
  d.requireToken = 'startup-access';
  await d.install(page, { token: false, sessionToken: 'sess-startup' });
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token') && req.method() === 'POST') {
      expect(req.headers()['authorization']).toBe('Bearer sess-startup');
      return json(route, 200, { access_token: 'startup-access', expires_in: 3600, scope: 'drive.readonly' });
    }
    return json(route, 200, { ok: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dmp:token') || 'null'));
  expect(stored && stored.token).toBe('startup-access');
});

test('a Drive 401 retries after a silent proxy refresh', async ({ page }) => {
  const d = await libraryDrive();
  d.requireToken = 'after-401';
  d.drive401Once = true;
  await d.install(page, { token: false, sessionToken: 'sess-401', accessToken: 'stale-access' });
  // install with token false skips the default token; seed a still-valid stale access token ourselves
  await page.addInitScript(() => {
    sessionStorage.setItem('dmp:token', JSON.stringify({ token: 'stale-access', expiry: Date.now() + 3600e3 }));
  });
  let tokenCalls = 0;
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token') && req.method() === 'POST') {
      tokenCalls += 1;
      return json(route, 200, { access_token: 'after-401', expires_in: 3600, scope: 'drive.readonly' });
    }
    return json(route, 200, { ok: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  expect(tokenCalls).toBeGreaterThan(0);
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
});

test('an offline proxy error keeps the saved session token', async ({ page }) => {
  const d = await libraryDrive();
  await d.install(page, { token: false, sessionToken: 'sess-offline' });
  await mockProxy(page, async (route) => route.abort('failed'));
  await page.goto('/');
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('dmp:proxySession'))).toBe('sess-offline');
});

test('proxy 401 refresh_expired clears the session and asks to reconnect', async ({ page }) => {
  const d = await libraryDrive();
  await d.install(page, { token: false, sessionToken: 'sess-expired' });
  await page.addInitScript(() => localStorage.setItem('dmp:consented', '1'));
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token')) return json(route, 401, { error: 'refresh_expired' });
    return json(route, 200, { ok: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('dmp:proxySession'))).toBe(null);
});

test('with no saved session the app falls back to GIS reconnect', async ({ page }) => {
  const d = await libraryDrive();
  await d.install(page, { token: false });
  await page.addInitScript(() => {
    localStorage.setItem('dmp:token', JSON.stringify({ token: 'expired', expiry: Date.now() - 1000, scope: '' }));
    localStorage.setItem('dmp:consented', '1');
  });
  let tokenCalls = 0;
  await mockProxy(page, async (route) => {
    tokenCalls += 1;
    return json(route, 500, { error: 'should-not-run' });
  });
  await page.goto('/');
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  await expect(page.getByTestId('reconnect')).toHaveText('Reconnect Google Drive');
  expect(tokenCalls).toBe(0);
});

test('IndexedDB backup restores the session after localStorage is wiped', async ({ page }) => {
  const d = await libraryDrive();
  d.requireToken = 'idb-access';
  await d.install(page, { token: false });
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token') && req.method() === 'POST') {
      return json(route, 200, { access_token: 'idb-access', expires_in: 3600, scope: 'drive.readonly' });
    }
    return json(route, 200, { ok: true });
  });
  await page.goto('/#pair=sess-idb');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.evaluate(() => {
    localStorage.removeItem('dmp:proxySession');
    localStorage.removeItem('dmp:proxyBase');
    localStorage.removeItem('dmp:token');
  });
  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('dmp:proxySession'))).toBe('sess-idb');
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
});

test('Settings stay-signed-in card is plain English when unlinked, with Manual setup collapsed', async ({ page }) => {
  const d = await libraryDrive();
  await d.install(page, { token: false });
  await page.goto('/');
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  await page.getByTestId('tab-offline').click();
  const card = page.getByTestId('proxy-signin');
  await expect(card).toContainText('Stay signed in to Google Drive');
  await expect(page.getByTestId('proxy-status')).toContainText('Not linked yet');
  await expect(card).toContainText('Keeps Google Drive connected on this device');
  await expect(page.getByTestId('proxy-next')).toContainText('Open your MusicMan pairing link on this device');
  await expect(card.getByTestId('proxy-manual')).toHaveJSProperty('open', false);
  await expect(card.getByText('Manual setup (advanced)')).toBeVisible();
  await expect(page.getByTestId('proxy-token')).toBeHidden();
  await expect(page.locator('body')).not.toContainText('this iPhone');
  await expect(page.locator('body')).not.toContainText('session token');
  await expect(page.locator('body')).not.toContainText('Paste session token');
  await card.getByText('Manual setup (advanced)').click();
  await expect(page.getByTestId('proxy-token')).toBeVisible();
  await expect(page.getByTestId('proxy-token')).toHaveAttribute('placeholder', 'Paste the sign-in code');
});

test('Settings can paste a sign-in code and Disconnect this device revokes it', async ({ page }) => {
  const d = await libraryDrive();
  d.requireToken = 'manual-access';
  await d.install(page, { token: false });
  let revoked = false;
  await mockProxy(page, async (route, req) => {
    const url = new URL(req.url());
    if (url.pathname.endsWith('/token') && req.method() === 'POST') {
      expect(req.headers()['authorization']).toBe('Bearer manual-sess');
      return json(route, 200, { access_token: 'manual-access', expires_in: 3600, scope: 'drive.readonly' });
    }
    if (url.pathname.endsWith('/revoke') && req.method() === 'POST') {
      revoked = true;
      expect(req.headers()['authorization']).toBe('Bearer manual-sess');
      return json(route, 200, { ok: true });
    }
    return json(route, 200, { ok: true });
  });
  await page.goto('/');
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('proxy-status')).toContainText('Not linked yet');
  await page.getByTestId('proxy-manual').locator('summary').click();
  await page.getByTestId('proxy-token').fill('manual-sess');
  await page.getByTestId('proxy-save').click();
  await expect(page.getByTestId('proxy-status')).toContainText('Connected — staying signed in automatically');
  await expect(page.getByTestId('proxy-disconnect')).toHaveText('Disconnect this device');
  await expect(page.getByTestId('conn-status')).toContainText('Connected to Google Drive');
  await page.getByTestId('proxy-disconnect').click();
  await expect(page.getByTestId('proxy-status')).toContainText('Not linked yet');
  expect(await page.evaluate(() => localStorage.getItem('dmp:proxySession'))).toBe(null);
  expect(revoked).toBe(true);
});
