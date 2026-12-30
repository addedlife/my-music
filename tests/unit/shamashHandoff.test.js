import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { requestHandoffToken, HANDOFF_REQUEST, HANDOFF_ACK, HANDOFF_RESPONSE, HANDOFF_ORIGINS } from '../../src/auth/shamashHandoff.js';
import { GoogleDriveAdapter, EDIT_SCOPE, BASE_SCOPES } from '../../src/drive/googleDriveAdapter.js';
import { ArtManager } from '../../src/art/artManager.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

function framed(reply) {
  const ls = new Set();
  const win = { addEventListener: (_, f) => ls.add(f), removeEventListener: (_, f) => ls.delete(f), sent: [] };
  win.emit = (e) => [...ls].forEach((f) => f(e));
  win.parent = { postMessage: (d, o) => { win.sent.push([d, o]); if (reply && o === HANDOFF_ORIGINS[0]) setTimeout(() => reply(win, d), 0); } };
  return win;
}

describe('Shamash sign-in handoff', () => {
  it('does nothing outside a frame', async () => { const w = {}; w.parent = w; expect(await requestHandoffToken({ win: w })).toBe(''); });
  it('accepts a token from Shamash, even after a slow mint', async () => {
    const w = framed((win, d) => {
      win.emit({ source: win.parent, origin: HANDOFF_ORIGINS[0], data: { type: HANDOFF_ACK, nonce: d.nonce } });
      setTimeout(() => win.emit({ source: win.parent, origin: HANDOFF_ORIGINS[0], data: { type: HANDOFF_RESPONSE, nonce: d.nonce, token: 'ct' } }), 60);
    });
    expect(await requestHandoffToken({ win: w, ackMs: 30, timeoutMs: 500 })).toBe('ct');
    expect(w.sent.every(([d, o]) => d.type === HANDOFF_REQUEST && HANDOFF_ORIGINS.includes(o))).toBe(true);
  });
  it('ignores other origins, other windows and wrong nonces', async () => {
    const w = framed((win, d) => {
      const data = { type: HANDOFF_RESPONSE, nonce: d.nonce, token: 'evil' };
      win.emit({ source: win.parent, origin: 'https://evil.example', data });
      win.emit({ source: {}, origin: HANDOFF_ORIGINS[0], data });
      win.emit({ source: win.parent, origin: HANDOFF_ORIGINS[0], data: { ...data, nonce: 'x' } });
    });
    expect(await requestHandoffToken({ win: w, ackMs: 30 })).toBe('');
  });
});

describe('Drive tokens from the signed-in account', () => {
  let revoke;
  beforeEach(() => {
    revoke = vi.fn();
    vi.stubGlobal('localStorage', mem()); vi.stubGlobal('sessionStorage', mem());
    vi.stubGlobal('window', { google: { accounts: { oauth2: { revoke } } } });
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) })));
  });
  afterEach(() => vi.unstubAllGlobals());
  const make = (fn = vi.fn(async () => ({ access_token: 'acct', expires_in: 3600, scope: BASE_SCOPES }))) => {
    const ad = new GoogleDriveAdapter({ clientId: 'c', folderId: 'f' }); ad.useAccountTokens(fn); return [ad, fn];
  };

  it('connects a brand new device with no prompt, sharing one request', async () => {
    const [ad, fn] = make();
    expect(await Promise.all([ad.restoreSession(), ad.ensureAuth()])).toEqual([true, true]);
    expect(ad.token).toBe('acct'); expect(fn).toHaveBeenCalledTimes(1);
  });
  it('does not inherit editing access from an expired token', async () => {
    const [ad] = make(() => Promise.resolve({ access_token: 'acct', expires_in: 3600 }));
    ad.grantedScopes = EDIT_SCOPE;
    await ad.ensureAuth(); expect(ad.hasEditAccess()).toBe(false);
  });
  it('keeps a still-valid editing token', async () => {
    const [ad, fn] = make();
    ad.applyTokenResponse({ access_token: 'gis', expires_in: 120, scope: EDIT_SCOPE }, { remember: false });
    expect(await ad.silentRefresh()).toBe(true); expect(fn).not.toHaveBeenCalled(); expect(ad.token).toBe('gis');
  });
  it('disconnecting never revokes the shared grant and stays off', async () => {
    const [ad] = make(); await ad.ensureAuth(); ad.disconnect();
    expect(revoke).not.toHaveBeenCalled(); expect(ad.hasAccountTokens()).toBe(false);
  });
  it('falls back quietly when the account is not the owner', async () => {
    const [ad] = make(() => Promise.reject(Object.assign(new Error('no'), { status: 403 })));
    expect(await ad.ensureAuth()).toBe(false); expect(ad.hasAccountTokens()).toBe(false);
  });
  it('opens Google during the tap once the server has failed', async () => {
    const [ad, fn] = make(vi.fn(() => Promise.reject(Object.assign(new Error('down'), { status: 500 }))));
    ad.connect = vi.fn(() => Promise.resolve());
    expect(await ad.restoreSession()).toBe(false);
    const p = ad.reconnect();
    expect(ad.connect).toHaveBeenCalledTimes(1); // synchronous, inside the tap
    expect(await p).toBe(true); expect(fn).toHaveBeenCalledTimes(1);
  });
  it('asks for a fresh tap instead of opening Google late', async () => {
    const [ad] = make(() => Promise.reject(Object.assign(new Error('down'), { status: 500 })));
    ad.connect = vi.fn(() => Promise.resolve());
    ad.setAccountOff(true);
    expect(await ad.reconnect()).toBe(false); expect(ad.connect).not.toHaveBeenCalled();
    const p = ad.reconnect({ direct: true }); expect(ad.connect).toHaveBeenCalledTimes(1); await p;
  });
  it('explains a blocked sign-in window in plain words', async () => {
    const [ad] = make();
    window.google.accounts.oauth2.initTokenClient = (c) => ({ requestAccessToken: () => c.error_callback({ type: 'popup_failed_to_open' }) });
    await expect(ad.connect()).rejects.toThrow(/blocked/);
  });
  it('covers load after the token lapsed', async () => {
    const [ad] = make();
    ad.fetchRange = vi.fn(async () => new Uint8Array(16));
    const art = new ArtManager(); art.attach({ adapter: ad });
    const t = { fileId: 'a', size: 10 };
    await art.run({ track: t, key: art.keyFor(t) });
    expect(ad.fetchRange).toHaveBeenCalled();
  });
  it('covers resume a minute after repeated network errors', async () => {
    const [ad] = make(); await ad.ensureAuth();
    ad.fetchRange = vi.fn(async () => new Uint8Array(16));
    const art = new ArtManager(); art.attach({ adapter: ad });
    art.rangeErrors = 3; art.rangeErrorAt = Date.now();
    const t = { fileId: 'a', size: 10 };
    await art.run({ track: t, key: 'f:a' }); expect(ad.fetchRange).not.toHaveBeenCalled();
    art.rangeErrorAt = Date.now() - 61000;
    await art.run({ track: t, key: 'f:a' }); expect(ad.fetchRange).toHaveBeenCalled();
  });
});
