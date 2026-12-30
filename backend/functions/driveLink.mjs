// Renews the owner's Google Drive grant for the server through a web OAuth client.
// Only a one-time link created ahead of time (its hash lives in _musicman_auth/link) can start it,
// and only the account that already owns the library can finish it.
import { createHash, timingSafeEqual } from 'node:crypto';

export const LINK_REDIRECT = 'https://musicman-connect.web.app/oauth/callback';
export const LINK_SCOPES = ['drive.readonly', 'drive.file', 'drive.appdata', 'userinfo.email'].map((s) => 'https://www.googleapis.com/auth/' + s);
const hash = (s) => createHash('sha256').update(String(s)).digest('hex');
const same = (a, b) => !!a && !!b && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function page(res, status, msg) {
  res.status(status);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>MusicMan</title><body style="font:18px system-ui;max-width:32em;margin:3em auto;padding:0 1em"><h2>MusicMan</h2><p>${msg}</p>`);
}

export function createDriveLink({ db, fetchFn = fetch, now = () => Date.now(), onLinked = () => {} }) {
  const col = () => db.collection('_musicman_auth');
  const read = async (id) => { const s = await col().doc(id).get(); return s.exists ? s.data() : null; };
  return async function handle(path, query, res) {
    if (path !== '/oauth/start' && path !== '/oauth/callback') return false;
    const state = typeof query.state === 'string' ? query.state : '';
    const link = await read('link');
    if (!link || !state || !(link.expiresAt > now()) || !same(hash(state), link.stateHash || '')) {
      page(res, 403, 'This link has expired. Ask for a new one.'); return true;
    }
    const client = await read('webClient');
    const session = await read('session');
    const owner = String((session && session.email) || '').toLowerCase();
    if (!client || !owner) { page(res, 503, 'Setup is not finished yet.'); return true; }
    if (path === '/oauth/start') {
      const q = new URLSearchParams({ client_id: client.clientId, redirect_uri: LINK_REDIRECT, response_type: 'code', access_type: 'offline', prompt: 'consent', login_hint: owner, scope: LINK_SCOPES.join(' '), state });
      res.status(302); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Location', 'https://accounts.google.com/o/oauth2/v2/auth?' + q); res.end('');
      return true;
    }
    if (typeof query.code !== 'string' || !query.code) { page(res, 400, 'Google approval was canceled. You can open the link again.'); return true; }
    const r = await fetchFn('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: query.code, client_id: client.clientId, client_secret: client.clientSecret, redirect_uri: LINK_REDIRECT, grant_type: 'authorization_code' }) });
    const t = await r.json().catch(() => ({}));
    if (!r.ok || !t.refresh_token) { console.error('drive link exchange failed', r.status, t.error || ''); page(res, 400, 'Google did not complete the approval. Open the link and try again.'); return true; }
    const u = await fetchFn('https://www.googleapis.com/oauth2/v2/userinfo', { headers: { Authorization: 'Bearer ' + t.access_token } });
    const info = u.ok ? await u.json() : {};
    if (String(info.email || '').toLowerCase() !== owner) { page(res, 403, 'Please approve with the Google account that holds the music library.'); return true; }
    if (!String(t.scope || '').split(' ').includes(LINK_SCOPES[0])) { page(res, 400, 'Google Drive access was not allowed. Open the link again and tick every box.'); return true; }
    await col().doc('webGrant').set({ refreshToken: t.refresh_token, email: owner, scopes: t.scope, linkedAt: new Date(now()), expiresIn: t.refresh_token_expires_in || 0 });
    await col().doc('link').delete();
    onLinked();
    page(res, 200, 'Google Drive is connected again. You can close this page and reopen MusicMan.');
    return true;
  };
}
