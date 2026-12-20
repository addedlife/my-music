import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { parseStoredToken, tokenUsable, tokenFresh, readStoredToken, writeStoredToken, TOKEN_KEY } from '../../src/drive/tokenSession.js';
import { GoogleDriveAdapter } from '../../src/drive/googleDriveAdapter.js';

const mem = () => {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

describe('Drive token persistence helpers', () => {
  it('keeps a still-valid token even when less than a minute remains', () => {
    const now = 1_000_000;
    expect(tokenUsable('abc', now + 20_000, now)).toBe(true);
    expect(tokenFresh('abc', now + 20_000, now)).toBe(false);
    expect(tokenUsable('abc', now - 1, now)).toBe(false);
    expect(parseStoredToken('{"token":"abc","expiry":2000000,"scope":"s"}')).toEqual({ token: 'abc', expiry: 2000000, scope: 's' });
    expect(parseStoredToken('nope')).toBe(null);
  });

  it('reads a usable token from storage and ignores an expired one', () => {
    const st = mem();
    writeStoredToken(st, { token: 'live', expiry: Date.now() + 30_000, scope: 'drive' });
    expect(readStoredToken(st).token).toBe('live');
    writeStoredToken(st, { token: 'dead', expiry: Date.now() - 5, scope: '' });
    expect(readStoredToken(st)).toBe(null);
    expect(st.getItem(TOKEN_KEY)).toContain('dead');
  });
});

describe('GoogleDriveAdapter session restore', () => {
  let store;
  beforeEach(() => {
    store = mem();
    vi.stubGlobal('localStorage', store);
    vi.stubGlobal('sessionStorage', mem());
    vi.stubGlobal('window', { google: null });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('reuses a stored token across adapter restarts without asking to reconnect', () => {
    writeStoredToken(store, { token: 'keep-me', expiry: Date.now() + 40 * 60_000, scope: 'https://www.googleapis.com/auth/drive.readonly' });
    store.setItem('dmp:consented', '1');
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    expect(ad.hasValidToken()).toBe(true);
    expect(ad.token).toBe('keep-me');
    clearTimeout(ad._refreshTimer);
  });

  it('does not treat a near-expiry token as signed out', () => {
    writeStoredToken(store, { token: 'soon', expiry: Date.now() + 25_000, scope: '' });
    const ad = new GoogleDriveAdapter({ clientId: 'cid', folderId: 'fid' });
    expect(ad.hasValidToken()).toBe(true);
    expect(ad.needsSilentRefresh()).toBe(true);
    clearTimeout(ad._refreshTimer);
  });

  it('attempts a silent GIS refresh with prompt none before giving up', async () => {
    store.setItem('dmp:consented', '1');
    writeStoredToken(store, { token: 'expired', expiry: Date.now() - 1000, scope: '' });
    const requestAccessToken = vi.fn((opts) => {
      expect(opts.prompt).toBe('none');
      window.google.accounts.oauth2._cb({ access_token: 'fresh', expires_in: 3600, scope: 'drive' });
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
    expect(ad.hasValidToken()).toBe(false);
    await expect(ad.restoreSession()).resolves.toBe(true);
    expect(ad.token).toBe('fresh');
    expect(requestAccessToken).toHaveBeenCalledTimes(1);
    expect(JSON.parse(store.getItem(TOKEN_KEY)).token).toBe('fresh');
    clearTimeout(ad._refreshTimer);
  });

  it('does not prompt when silent refresh fails and there is no valid token', async () => {
    store.setItem('dmp:consented', '1');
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
    expect(ad.hasValidToken()).toBe(false);
  });
});
