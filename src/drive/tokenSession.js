// Persist and judge the Google Drive access token across reloads and PWA restarts.
// GIS browser tokens last about an hour and have no refresh token; a still-valid
// stored token is reused as-is. When a persistent proxy session is saved, a silent
// POST /token refresh runs first. GIS prompt:'none' is the fallback after that.

export const TOKEN_KEY = 'dmp:token';
export const TOKEN_REFRESH_AHEAD_MS = 5 * 60 * 1000;

export function parseStoredToken(raw) {
  try {
    const t = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw;
    if (!t || !t.token) return null;
    const expiry = Number(t.expiry);
    if (!Number.isFinite(expiry) || expiry <= 0) return null;
    return { token: String(t.token), expiry, scope: t.scope ? String(t.scope) : '' };
  } catch {
    return null;
  }
}

/** Token can still be sent to Drive. */
export function tokenUsable(token, expiry, now = Date.now()) {
  return !!token && Number(expiry) > now;
}

/** Token is usable and not close enough to expiry that a silent refresh should run first. */
export function tokenFresh(token, expiry, now = Date.now(), aheadMs = TOKEN_REFRESH_AHEAD_MS) {
  return tokenUsable(token, expiry, now) && Number(expiry) > now + aheadMs;
}

export function readStoredToken(storage, now = Date.now()) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  let raw = null;
  try { raw = storage.getItem(TOKEN_KEY); } catch { return null; }
  const t = parseStoredToken(raw);
  return tokenUsable(t && t.token, t && t.expiry, now) ? t : null;
}

export function writeStoredToken(storage, { token, expiry, scope = '' } = {}) {
  if (!storage || typeof storage.setItem !== 'function' || !token || !expiry) return false;
  try {
    storage.setItem(TOKEN_KEY, JSON.stringify({ token, expiry, scope: scope || '' }));
    return true;
  } catch {
    return false;
  }
}

export function clearStoredToken(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try { storage.removeItem(TOKEN_KEY); } catch {}
}
