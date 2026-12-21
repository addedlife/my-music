// Persistent Google Drive sign-in via the MusicMan token-refresh proxy.
// The opaque session token lives in localStorage and IndexedDB so an iOS PWA restart
// cannot drop it. Access tokens still come from POST /token and last about an hour.

import * as defaultIdb from '../storage/idb.js';

export const DEFAULT_PROXY_BASE = 'https://us-central1-onetaskonly-app.cloudfunctions.net/musicmanAuth';
export const SESSION_KEY = 'dmp:proxySession';
export const PROXY_BASE_KEY = 'dmp:proxyBase';
export const IDB_SESSION_KEY = 'proxySession';
export const IDB_BASE_KEY = 'proxyBase';

export function normalizeProxyBase(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  return s || DEFAULT_PROXY_BASE;
}

export function parsePairHash(hash) {
  const m = /^#pair=([^&]+)/.exec(String(hash || ''));
  if (!m) return '';
  try { return decodeURIComponent(m[1]).trim(); } catch { return String(m[1] || '').trim(); }
}

export function readProxySession(storage = globalThis.localStorage) {
  let sessionToken = '';
  let proxyBase = DEFAULT_PROXY_BASE;
  if (!storage || typeof storage.getItem !== 'function') return { sessionToken, proxyBase };
  try { sessionToken = String(storage.getItem(SESSION_KEY) || '').trim(); } catch {}
  try { proxyBase = normalizeProxyBase(storage.getItem(PROXY_BASE_KEY)); } catch { proxyBase = DEFAULT_PROXY_BASE; }
  return { sessionToken, proxyBase };
}

export function writeProxySession(storage, { sessionToken, proxyBase } = {}) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  const token = String(sessionToken || '').trim();
  if (!token) return false;
  try {
    storage.setItem(SESSION_KEY, token);
    storage.setItem(PROXY_BASE_KEY, normalizeProxyBase(proxyBase));
    return true;
  } catch {
    return false;
  }
}

export function clearProxySession(storage = globalThis.localStorage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  try { storage.removeItem(SESSION_KEY); } catch {}
  try { storage.removeItem(PROXY_BASE_KEY); } catch {}
}

export function hasProxySession(storage = globalThis.localStorage) {
  return !!readProxySession(storage).sessionToken;
}

// Reads #pair=<sessionToken>, saves it, and strips the hash from the address bar.
export function consumePairHash({
  loc = globalThis.location,
  hist = globalThis.history,
  storage = globalThis.localStorage,
} = {}) {
  const token = parsePairHash(loc && loc.hash);
  if (!token) return '';
  writeProxySession(storage, { sessionToken: token, proxyBase: readProxySession(storage).proxyBase });
  try {
    if (hist && typeof hist.replaceState === 'function' && loc) {
      hist.replaceState(null, '', String(loc.pathname || '') + String(loc.search || ''));
    }
  } catch {}
  return token;
}

async function idbApi(idb) {
  if (idb && typeof idb.metaGet === 'function' && typeof idb.metaSet === 'function') return idb;
  return defaultIdb;
}

export async function backupProxySessionToIdb(session = readProxySession(), idb) {
  const api = await idbApi(idb);
  if (!api) return false;
  try {
    if (session && session.sessionToken) {
      await api.metaSet(IDB_SESSION_KEY, session.sessionToken);
      await api.metaSet(IDB_BASE_KEY, normalizeProxyBase(session.proxyBase));
    } else {
      if (typeof api.metaSet === 'function') {
        await api.metaSet(IDB_SESSION_KEY, '');
        await api.metaSet(IDB_BASE_KEY, '');
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function saveProxySessionEverywhere(session, { storage = globalThis.localStorage, idb } = {}) {
  const ok = writeProxySession(storage, session);
  if (ok) await backupProxySessionToIdb(readProxySession(storage), idb);
  return ok;
}

export async function clearProxySessionEverywhere({ storage = globalThis.localStorage, idb } = {}) {
  clearProxySession(storage);
  const api = await idbApi(idb);
  if (!api) return;
  try {
    await api.metaSet(IDB_SESSION_KEY, '');
    await api.metaSet(IDB_BASE_KEY, '');
  } catch {}
}

// If localStorage was wiped (common on iOS PWA), restore the session from IndexedDB.
// If localStorage still has it, refresh the IndexedDB backup.
export async function hydrateProxySession({ storage = globalThis.localStorage, idb } = {}) {
  const local = readProxySession(storage);
  if (local.sessionToken) {
    await backupProxySessionToIdb(local, idb);
    return local;
  }
  const api = await idbApi(idb);
  if (!api) return local;
  try {
    const sessionToken = String((await api.metaGet(IDB_SESSION_KEY)) || '').trim();
    if (!sessionToken) return local;
    const proxyBase = normalizeProxyBase(await api.metaGet(IDB_BASE_KEY));
    writeProxySession(storage, { sessionToken, proxyBase });
    return readProxySession(storage);
  } catch {
    return local;
  }
}

export function proxyUrl(base, path) {
  return normalizeProxyBase(base) + path;
}
