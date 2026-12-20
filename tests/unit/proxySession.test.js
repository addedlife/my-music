import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_PROXY_BASE, SESSION_KEY, PROXY_BASE_KEY, parsePairHash, consumePairHash,
  readProxySession, writeProxySession, clearProxySession, hydrateProxySession,
  saveProxySessionEverywhere, clearProxySessionEverywhere,
} from '../../src/drive/proxySession.js';
import { GoogleDriveAdapter } from '../../src/drive/googleDriveAdapter.js';
import { TOKEN_KEY, writeStoredToken } from '../../src/drive/tokenSession.js';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

const idbMem = () => {
  const m = new Map();
  return {
    metaGet: async (k) => (m.has(k) ? m.get(k) : undefined),
    metaSet: async (k, v) => { m.set(k, v); },
    dump: m,
  };
};

describe('persistent proxy session storage', () => {
  it('parses #pair= tokens and ignores other hashes', () => {
    expect(parsePairHash('#pair=abc123')).toBe('abc123');
    expect(parsePairHash('#pair=tok%2Fen')).toBe('tok/en');
    expect(parsePairHash('#setup=xyz')).toBe('');
    expect(parsePairHash('')).toBe('');
  });

  it('captures #pair= from the URL, saves the token, and strips the hash', () => {
    const storage = mem();
    const loc = { hash: '#pair=sess-42', pathname: '/my-music/', search: '?x=1' };
    const hist = { replaceState: vi.fn() };
    expect(consumePairHash({ loc, hist, storage })).toBe('sess-42');
    expect(storage.getItem(SESSION_KEY)).toBe('sess-42');
    expect(storage.getItem(PROXY_BASE_KEY)).toBe(DEFAULT_PROXY_BASE);
    expect(hist.replaceState).toHaveBeenCalledWith(null, '', '/my-music/?x=1');
  });

  it('restores a wiped localStorage session from IndexedDB', async () => {
    const storage = mem();
    const idb = idbMem();
    await saveProxySessionEverywhere({ sessionToken: 'keep-idb', proxyBase: DEFAULT_PROXY_BASE }, { storage, idb });
    clearProxySession(storage);
    expect(readProxySession(storage).sessionToken).toBe('');
    const restored = await hydrateProxySession({ storage, idb });
    expect(restored.sessionToken).toBe('keep-idb');
    expect(storage.getItem(SESSION_KEY)).toBe('keep-idb');
  });

  it('clears both localStorage and the IndexedDB backup', async () => {
    const storage = mem();
    const idb = idbMem();
    await saveProxySessionEverywhere({ sessionToken: 'gone' }, { storage, idb });
    await clearProxySessionEverywhere({ storage, idb });
    expect(readProxySession(storage).sessionToken).toBe('');
    expect(await idb.metaGet('proxySession')).toBe('');
  });
});

describe('GoogleDriveAdapter persistent proxy refresh', () => {
  let store;
  beforeEach(() => {
    store = mem();
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('sessionStorage', mem());
    vi.stubGlobal('window', { google: null });
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const proxyOk = (token = 'proxy-access') => {
    fetch.mockImplementation(async (url, opts) => {
      if (String(url).endsWith('/token')) {
        expect(opts.method).toBe('POST');
        expect(opts.headers.Authorization).toMatch(/^Bearer /);
        return { ok: true, status: 200, json: async () => ({ access_token: token, expires_in: 3600, scope: 'drive.readonly' }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
  };

  it('silently refreshes from the proxy on startup when a session is saved', async () => {
    writeProxySession(store, { sessionToken: 'sess-start' });
    proxyOk('from-proxy');
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    expect(ad.hasValidToken()).toBe(false);
    await expect(ad.restoreSession()).resolves.toBe(true);
    expect(ad.token).toBe('from-proxy');
    expect(JSON.parse(store.getItem(TOKEN_KEY)).token).toBe('from-proxy');
    expect(fetch.mock.calls.some(([u]) => String(u).endsWith('/token'))).toBe(true);
    clearTimeout(ad._refreshTimer);
  });

  it('deduplicates concurrent proxy token requests', async () => {
    writeProxySession(store, { sessionToken: 'sess-dedupe' });
    let calls = 0;
    fetch.mockImplementation(async (url) => {
      if (String(url).endsWith('/token')) {
        calls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return { ok: true, status: 200, json: async () => ({ access_token: 'one', expires_in: 3600, scope: '' }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    const [a, b] = await Promise.all([ad.proxyRefresh(), ad.proxyRefresh()]);
    expect(a.ok && b.ok).toBe(true);
    expect(calls).toBe(1);
    clearTimeout(ad._refreshTimer);
  });

  it('retries Drive after a 401 by refreshing through the proxy', async () => {
    writeProxySession(store, { sessionToken: 'sess-401' });
    writeStoredToken(store, { token: 'stale', expiry: Date.now() + 40 * 60_000, scope: '' });
    let driveCalls = 0;
    fetch.mockImplementation(async (url, opts) => {
      if (String(url).endsWith('/token')) {
        return { ok: true, status: 200, json: async () => ({ access_token: 'renewed', expires_in: 3600, scope: '' }) };
      }
      if (String(url).includes('googleapis.com')) {
        driveCalls += 1;
        const auth = opts && opts.headers && opts.headers.Authorization;
        if (auth === 'Bearer stale') return { ok: false, status: 401, clone() { return this; }, text: async () => 'expired' };
        return { ok: true, status: 200, json: async () => ({ files: [] }), headers: { get: () => 'application/json' } };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    const body = await ad.json('https://www.googleapis.com/drive/v3/files?q=x');
    expect(body).toEqual({ files: [] });
    expect(ad.token).toBe('renewed');
    expect(driveCalls).toBeGreaterThanOrEqual(2);
    clearTimeout(ad._refreshTimer);
  });

  it('keeps the saved session when the proxy is unreachable', async () => {
    writeProxySession(store, { sessionToken: 'sess-offline' });
    fetch.mockImplementation(async (url) => {
      if (String(url).endsWith('/token')) throw new TypeError('Failed to fetch');
      return { ok: true, status: 200, json: async () => ({}) };
    });
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    await expect(ad.restoreSession()).resolves.toBe(false);
    expect(store.getItem(SESSION_KEY)).toBe('sess-offline');
    expect(ad.hasProxySession()).toBe(true);
    expect(ad.hasValidToken()).toBe(false);
  });

  it('clears the saved session when the proxy returns 401 refresh_expired', async () => {
    writeProxySession(store, { sessionToken: 'sess-dead' });
    store.setItem('dmp:consented', '1');
    fetch.mockImplementation(async (url) => {
      if (String(url).endsWith('/token')) {
        return { ok: false, status: 401, json: async () => ({ error: 'refresh_expired' }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: (cfg) => ({
            requestAccessToken: () => cfg.callback({ error: 'interaction_required' }),
          }),
        },
      },
    };
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    await expect(ad.restoreSession()).resolves.toBe(false);
    expect(store.getItem(SESSION_KEY)).toBe(null);
    expect(ad.hasProxySession()).toBe(false);
  });

  it('falls back to GIS silent refresh when no proxy session is stored', async () => {
    store.setItem('dmp:consented', '1');
    writeStoredToken(store, { token: 'expired', expiry: Date.now() - 1000, scope: '' });
    const requestAccessToken = vi.fn((opts) => {
      expect(opts.prompt).toBe('none');
      window.google.accounts.oauth2._cb({ access_token: 'gis-fresh', expires_in: 3600, scope: 'drive' });
    });
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: (cfg) => {
            window.google.accounts.oauth2._cb = cfg.callback;
            return { requestAccessToken };
          },
        },
      },
    };
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    await expect(ad.restoreSession()).resolves.toBe(true);
    expect(ad.token).toBe('gis-fresh');
    expect(requestAccessToken).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls.some(([u]) => String(u).includes('/token'))).toBe(false);
    clearTimeout(ad._refreshTimer);
  });
});
