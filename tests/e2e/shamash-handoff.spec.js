import { test, expect } from '@playwright/test';
import { FakeDrive, buildMp3 } from './fakeDrive.js';

// The built app served at its real origin inside a fake Shamash page, with Firebase faked.
const SHAMASH = 'https://onetaskonly-app.firebaseapp.com';
const MM = 'https://addedlife.github.io';
const API = 'https://us-central1-onetaskonly-app.cloudfunctions.net/musicmanApi';
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS' };
const json = (r, o, status = 200) => r.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(o) });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test.use({ serviceWorkers: 'block' });

test('inside Shamash the owner is signed in, Drive connects and covers load @phone', async ({ page, baseURL }) => {
  const d = new FakeDrive();
  const mp3 = buildMp3({ color: [200, 30, 30], title: 'Handoff Song' });
  d.put('h1', 'h1.mp3', mp3); d.addToIndex('h1', 'Handoff Song', mp3.length, 0);
  d.requireToken = 'account-access';
  await page.route(/^https:\/\//, (r) => r.abort());
  await d.install(page, { token: false });
  await page.route(MM + '/my-music/**', async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ response: await r.fetch({ url: new URL(u.pathname.replace('/my-music', '') + u.search, baseURL).href }) });
  });
  await page.route(SHAMASH + '/', (r) => r.fulfill({ contentType: 'text/html', body: `<iframe src="${MM}/my-music/" style="width:100%;height:90vh;border:0"></iframe><script>
    window.asked = 0;
    addEventListener('message', (e) => {
      if (e.origin !== '${MM}' || e.data.type !== 'musicman:handoff:request') return;
      window.asked++;
      e.source.postMessage({ type: 'musicman:handoff:ack', nonce: e.data.nonce }, e.origin);
      e.source.postMessage({ type: 'musicman:handoff:response', nonce: e.data.nonce, token: 'custom-1' }, e.origin);
    });</script>` }));
  const now = Math.floor(Date.now() / 1000);
  const email = 'weremarried15years@gmail.com';
  const idToken = b64({ alg: 'none' }) + '.' + b64({ sub: 'u1', user_id: 'u1', iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { sign_in_provider: 'custom' } }) + '.x';
  await page.route('https://identitytoolkit.googleapis.com/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (r.request().url().includes('signInWithCustomToken')) return json(r, { idToken, refreshToken: 'r', expiresIn: '3600', isNewUser: false });
    return json(r, { users: [{ localId: 'u1', email, emailVerified: true, providerUserInfo: [{ providerId: 'google.com', email }] }] });
  });
  let minted = 0;
  await page.route(API + '/**', (r) => {
    const p = new URL(r.request().url()).pathname;
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p.endsWith('/session/bootstrap')) return json(r, { ok: true, user: { uid: 'u1', email, emailVerified: true, displayName: 'Owner', role: 'admin', status: 'active', provider: 'google.com' }, permissions: { isAdmin: true } });
    if (p.endsWith('/admin/drive-token')) { minted++; return json(r, { ok: true, access_token: 'account-access', expires_in: 3600, scope: 'https://www.googleapis.com/auth/drive.readonly' }); }
    return json(r, { ok: true, messages: [], providers: { google: true, email: true } });
  });
  await page.goto(SHAMASH + '/');
  const f = page.frameLocator('iframe');
  await expect(f.getByTestId('track-row').first()).toBeVisible({ timeout: 15000 });
  await expect(f.locator('.art[data-fid="h1"] img.art-img').first()).toBeVisible();
  await expect(f.getByTestId('reconnect-banner')).toHaveCount(0);
  expect(minted).toBe(1);
  expect(await page.evaluate(() => window.asked)).toBe(1);
  await f.getByTestId('tab-offline').click();
  await expect(f.getByTestId('proxy-status')).toContainText('staying signed in automatically');
});

test('Reconnect opens Google sign-in when the server cannot renew Drive @phone', async ({ page, baseURL }) => {
  const d = new FakeDrive();
  const mp3 = buildMp3({ color: [200, 30, 30], title: 'Handoff Song' });
  d.put('h1', 'h1.mp3', mp3); d.addToIndex('h1', 'Handoff Song', mp3.length, 0);
  d.requireToken = 'account-access';
  await page.route(/^https:\/\//, (r) => r.abort());
  await d.install(page, { token: false });
  await page.addInitScript(() => {
    let inTap = false;
    addEventListener('click', () => { inTap = true; setTimeout(() => { inTap = false; }, 0); }, true);
    window.google = { accounts: { oauth2: { initTokenClient: (cfg) => ({ requestAccessToken: () => {
      if (!inTap) { cfg.error_callback({ type: 'popup_failed_to_open' }); return; }
      setTimeout(() => cfg.callback({ access_token: 'account-access', expires_in: 3600, scope: cfg.scope }), 10);
    } }) } } };
  });
  await page.route(MM + '/my-music/**', async (r) => {
    const u = new URL(r.request().url());
    await r.fulfill({ response: await r.fetch({ url: new URL(u.pathname.replace('/my-music', '') + u.search, baseURL).href }) });
  });
  await page.route(SHAMASH + '/', (r) => r.fulfill({ contentType: 'text/html', body: `<iframe src="${MM}/my-music/" style="width:100%;height:90vh;border:0"></iframe><script>
    window.asked = 0;
    addEventListener('message', (e) => {
      if (e.origin !== '${MM}' || e.data.type !== 'musicman:handoff:request') return;
      window.asked++;
      e.source.postMessage({ type: 'musicman:handoff:ack', nonce: e.data.nonce }, e.origin);
      e.source.postMessage({ type: 'musicman:handoff:response', nonce: e.data.nonce, token: 'custom-1' }, e.origin);
    });</script>` }));
  const now = Math.floor(Date.now() / 1000);
  const email = 'weremarried15years@gmail.com';
  const idToken = b64({ alg: 'none' }) + '.' + b64({ sub: 'u1', user_id: 'u1', iat: now, auth_time: now, exp: now + 3600, email, email_verified: true, firebase: { sign_in_provider: 'custom' } }) + '.x';
  await page.route('https://identitytoolkit.googleapis.com/**', (r) => {
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (r.request().url().includes('signInWithCustomToken')) return json(r, { idToken, refreshToken: 'r', expiresIn: '3600', isNewUser: false });
    return json(r, { users: [{ localId: 'u1', email, emailVerified: true, providerUserInfo: [{ providerId: 'google.com', email }] }] });
  });
  let minted = 0;
  await page.route(API + '/**', (r) => {
    const p = new URL(r.request().url()).pathname;
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: CORS });
    if (p.endsWith('/session/bootstrap')) return json(r, { ok: true, user: { uid: 'u1', email, emailVerified: true, displayName: 'Owner', role: 'admin', status: 'active', provider: 'google.com' }, permissions: { isAdmin: true } });
    if (p.endsWith('/admin/drive-token')) { minted++; return json(r, { ok: false, error: 'Drive token refresh failed (400)' }, 500); }
    return json(r, { ok: true, messages: [], providers: { google: true, email: true } });
  });
  await page.goto(SHAMASH + '/');
  const f = page.frameLocator('iframe');
  await f.getByTestId('reconnect').click({ timeout: 15000 });
  await expect(f.getByTestId('track-row').first()).toBeVisible({ timeout: 15000 });
  await expect(f.getByTestId('reconnect-banner')).toHaveCount(0);
  expect(minted).toBeGreaterThan(0);
});
