import { AuthRequiredError, DriveError, EditAccessError, abortableSleep, backoffDelay } from './adapter.js';
import { preparePlayableBlob } from '../audio/audioBlob.js';
import { TOKEN_KEY, TOKEN_REFRESH_AHEAD_MS, parseStoredToken, tokenUsable, tokenFresh, writeStoredToken, clearStoredToken } from './tokenSession.js';
import {
  DEFAULT_PROXY_BASE, readProxySession, hasProxySession as storedProxySession, hydrateProxySession as loadProxySession,
  saveProxySessionEverywhere, clearProxySessionEverywhere, clearProxySession, proxyUrl,
} from './proxySession.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const BASE_SCOPES = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';
export const APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
// Full Drive access, asked for only when you first edit a song (your MP3s and library-index.json
// weren't created by this app, so drive.file can't change them). Playback never needs it.
export const EDIT_SCOPE = 'https://www.googleapis.com/auth/drive';
const EDIT_KEY = 'dmp:editScope';
const APPDATA_KEY = 'dmp:useAppData';
const STATE_ID_KEY = 'dmp:stateFileId';
const STATE_NAME = 'player-state.json';
const INDEX_NAME = 'library-index.json';
const EXTRA_NAME = 'library-extra.json'; // app-owned supplement to library-index.json
const EXTRA_ID_KEY = 'dmp:extraFileId';
const EXPORTER_STATUS_NAME = 'exporter-status.json';
const EXPORTER_COMMAND_NAME = 'exporter-command.json';
const EXPORTER_COMMAND_ID_KEY = 'dmp:exporterCommandFileId';
const ACCOUNT_OFF_KEY = 'dmp:accountDriveOff'; // this device was disconnected on purpose
const ACCOUNT_TOKEN_KEY = 'dmp:accountToken';
const HINT_KEY = 'dmp:loginHint'; // the signed-in Google account, so reconnect skips the account chooser

let gisPromise = null;
export function loadGis() {
  if (typeof window !== 'undefined' && window.google && window.google.accounts && window.google.accounts.oauth2) return Promise.resolve();
  if (!gisPromise) gisPromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = GIS_SRC; s.async = true; s.defer = true;
    s.onload = () => res(); s.onerror = () => { gisPromise = null; rej(new Error('Could not load Google sign-in')); };
    document.head.appendChild(s);
  });
  return gisPromise;
}

const q = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// Read a Drive media response, reporting bytes as they arrive so download progress can move mid-file.
async function readAudioBlob(res, onProgress, signal) {
  const ct = (res.headers && res.headers.get && res.headers.get('content-type')) || '';
  const total = Number(res.headers && res.headers.get && res.headers.get('content-length')) || 0;
  if (onProgress && res.body && typeof res.body.getReader === 'function') {
    const rd = res.body.getReader();
    const chunks = [];
    let received = 0;
    try {
      for (;;) {
        if (signal && signal.aborted) { try { await rd.cancel(); } catch {} throw new DOMException('Aborted', 'AbortError'); }
        const { done, value } = await rd.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength || value.length || 0;
        try { onProgress({ received, total: total || received }); } catch {}
      }
    } catch (e) {
      try { await rd.cancel(); } catch {}
      throw e;
    }
    return new Blob(chunks, { type: ct });
  }
  const buf = await res.arrayBuffer();
  if (onProgress) try { onProgress({ received: buf.byteLength, total: buf.byteLength }); } catch {}
  return new Blob([buf], { type: ct });
}

export class GoogleDriveAdapter extends EventTarget {
  constructor({ clientId = '', folderId = '' } = {}) {
    super();
    this.kind = 'google';
    this.clientId = clientId; this.folderId = folderId;
    this.token = null; this.tokenExpiry = 0; this.grantedScopes = '';
    this.mp3FolderId = null;
    this.authRestoring = false;
    this._silent = null;
    this._proxy = null;
    this._refreshTimer = 0;
    this.proxySessionToken = '';
    this.proxyBase = DEFAULT_PROXY_BASE;
    // The token lives in localStorage so closing, refreshing or suspending the installed app
    // (iOS PWA) does not wipe a token that is still valid. sessionStorage is migrated once.
    this.restoreStoredToken();
    this.restoreProxySession();
  }
  // A signed-in owner gets Drive tokens from musicmanApi with their account, so no device pairing is needed.
  useAccountTokens(fetchToken) { this._accountTokens = fetchToken; this._accountFailedAt = 0; this._accountDown = false; }
  hasAccountTokens() {
    if (!this._accountTokens) return false;
    try { return localStorage.getItem(ACCOUNT_OFF_KEY) !== '1'; } catch { return true; }
  }
  canRefreshSilently() { return this.hasAccountTokens() || this.hasProxySession(); }
  setAccountOff(off) { try { if (off) localStorage.setItem(ACCOUNT_OFF_KEY, '1'); else localStorage.removeItem(ACCOUNT_OFF_KEY); } catch {} }
  isAccountToken() { try { return !!this.token && localStorage.getItem(ACCOUNT_TOKEN_KEY) === String(this.tokenExpiry); } catch { return false; } }
  async accountRefresh() {
    if (this._accountFailedAt && Date.now() - this._accountFailedAt < 20000) return { ok: false, reason: 'http' };
    try {
      const body = await this._accountTokens({ fresh: !!this._forceFresh });
      this._forceFresh = false;
      if (!body || !body.access_token) throw new Error('No token');
      this._accountFailedAt = 0;
      this._accountDown = false;
      // Never inherit the previous token's scopes: this one may not include editing.
      this.applyTokenResponse({ ...body, scope: body.scope || BASE_SCOPES }, { remember: true, account: true });
      return { ok: true };
    } catch (e) {
      if (e && (e.status === 403 || e.status === 404)) { this._accountTokens = null; return { ok: false, reason: 'unauthorized' }; }
      this._accountFailedAt = Date.now();
      this._accountDown = true;
      return { ok: false, reason: 'http' };
    }
  }
  // Reconnect from a tap. Safari only lets Google's window open during the tap itself, so the
  // window is never opened after waiting on the server. Resolves false when a fresh tap is needed.
  async reconnect({ direct = false } = {}) {
    if (!direct && this._accountTokens && !this._accountDown) {
      this.setAccountOff(false);
      this._accountFailedAt = 0;
      return this.ensureAuth();
    }
    if (this._accountTokens) this.setAccountOff(false); // the background refresh keeps trying the server
    await this.connect();
    return true;
  }
  restoreProxySession() {
    const s = readProxySession();
    this.proxySessionToken = s.sessionToken;
    this.proxyBase = s.proxyBase;
    return !!this.proxySessionToken;
  }
  hasProxySession() { return !!this.proxySessionToken || storedProxySession(); }
  async hydrateProxySession() {
    const s = await loadProxySession();
    this.proxySessionToken = s.sessionToken;
    this.proxyBase = s.proxyBase;
    return !!this.proxySessionToken;
  }
  async saveProxySession(sessionToken, proxyBase) {
    const ok = await saveProxySessionEverywhere({ sessionToken, proxyBase: proxyBase || this.proxyBase || DEFAULT_PROXY_BASE });
    this.restoreProxySession();
    return ok;
  }
  async clearProxySession() {
    this.proxySessionToken = '';
    this.proxyBase = DEFAULT_PROXY_BASE;
    await clearProxySessionEverywhere();
  }
  restoreStoredToken() {
    try {
      let raw = localStorage.getItem(TOKEN_KEY);
      if (!raw) { raw = sessionStorage.getItem(TOKEN_KEY); if (raw) { try { localStorage.setItem(TOKEN_KEY, raw); } catch {} } }
      try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
      const t = parseStoredToken(raw);
      if (t && tokenUsable(t.token, t.expiry)) {
        this.token = t.token; this.tokenExpiry = t.expiry; this.grantedScopes = t.scope || '';
        this.scheduleSilentRefresh();
        return true;
      }
    } catch {}
    return false;
  }
  persistToken() {
    writeStoredToken(localStorage, { token: this.token, expiry: this.tokenExpiry, scope: this.grantedScopes });
  }
  isConfigured() { return !!(this.clientId && this.folderId); }
  hasValidToken() { return tokenUsable(this.token, this.tokenExpiry); }
  needsSilentRefresh() { return this.hasValidToken() && !tokenFresh(this.token, this.tokenExpiry); }
  get useAppData() { return localStorage.getItem(APPDATA_KEY) === '1'; }
  scopes() { return BASE_SCOPES + (this.useAppData ? ' ' + APPDATA_SCOPE : '') + (localStorage.getItem(EDIT_KEY) === '1' ? ' ' + EDIT_SCOPE : ''); }
  hasEditAccess() { return this.hasValidToken() && (' ' + this.grantedScopes + ' ').includes(' ' + EDIT_SCOPE + ' '); }
  preload() { if (this.isConfigured()) loadGis().catch(() => {}); }
  consented() {
    try {
      return this.hasAccountTokens() || this.hasProxySession() || localStorage.getItem('dmp:consented') === '1' || !!localStorage.getItem(HINT_KEY) || !!parseStoredToken(localStorage.getItem(TOKEN_KEY));
    } catch { return this.canRefreshSilently(); }
  }

  applyTokenResponse(resp, { remember = true, account = false } = {}) {
    this.token = resp.access_token;
    this.tokenExpiry = Date.now() + (Number(resp.expires_in) || 3600) * 1000;
    this.grantedScopes = resp.scope || this.grantedScopes || '';
    this.persistToken();
    try { if (account) localStorage.setItem(ACCOUNT_TOKEN_KEY, String(this.tokenExpiry)); else localStorage.removeItem(ACCOUNT_TOKEN_KEY); } catch {}
    try { localStorage.setItem('dmp:consented', '1'); } catch {}
    if (this.hasEditAccess()) try { localStorage.setItem(EDIT_KEY, '1'); } catch {}
    if (remember) this.rememberAccount();
    this.scheduleSilentRefresh();
    this.dispatchEvent(new Event('authchange'));
  }

  scheduleSilentRefresh() {
    clearTimeout(this._refreshTimer);
    if (!this.hasValidToken() || typeof setTimeout !== 'function') return;
    const wait = Math.max(15000, this.tokenExpiry - Date.now() - TOKEN_REFRESH_AHEAD_MS);
    this._refreshTimer = setTimeout(() => { this.silentRefresh().catch(() => {}); }, wait);
  }

  // Must be called from a user gesture. GIS is preloaded at boot so the popup opens synchronously.
  connect({ prompt, scope, silent = false } = {}) {
    if (!this.isConfigured()) return Promise.reject(new Error('Set up your Client ID and Folder ID first'));
    const start = () => new Promise((res, rej) => {
      let done = false;
      const finish = (err) => { if (done) return; done = true; if (err) rej(err); else res(); };
      const timer = silent ? setTimeout(() => finish(new Error('Silent sign-in timed out')), 8000) : 0;
      const client = window.google.accounts.oauth2.initTokenClient({
        client_id: this.clientId,
        scope: scope || this.scopes(),
        include_granted_scopes: true,
        callback: (resp) => {
          clearTimeout(timer);
          if (resp.error) { finish(new Error(resp.error_description || resp.error)); return; }
          this.applyTokenResponse(resp, { remember: !silent });
          finish();
        },
        error_callback: (e) => {
          clearTimeout(timer);
          const type = (e && e.type) || '';
          const err = new Error(type === 'popup_failed_to_open' ? 'The Google sign-in window was blocked. Allow pop-ups for MusicMan and try again.'
            : type === 'popup_closed' || !type ? 'Sign-in was closed' : 'Google sign-in did not finish. Try again.');
          err.code = type;
          finish(err);
        },
      });
      const opts = { prompt: silent ? 'none' : (prompt ?? (this.consented() ? '' : 'consent')) };
      let hint = ''; try { hint = localStorage.getItem(HINT_KEY) || ''; } catch {}
      if (hint) opts.hint = hint; // login_hint: Google goes straight to this account
      client.requestAccessToken(opts);
    });
    if (window.google && window.google.accounts && window.google.accounts.oauth2) return start();
    return loadGis().then(start);
  }

  // Ask the persistent proxy for a fresh Drive access token. Concurrent callers share one request.
  proxyRefresh() {
    if (this._proxy) return this._proxy;
    this._proxy = this._proxyRefreshOnce().finally(() => { this._proxy = null; });
    return this._proxy;
  }
  async _proxyRefreshOnce() {
    await this.hydrateProxySession();
    const session = this.proxySessionToken;
    if (!session) return { ok: false, reason: 'none' };
    let res;
    try {
      res = await fetch(proxyUrl(this.proxyBase, '/token'), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
      });
    } catch {
      return { ok: false, reason: 'network' };
    }
    if (res.status === 401) {
      await this.clearProxySession();
      return { ok: false, reason: 'unauthorized' };
    }
    if (!res.ok) return { ok: false, reason: 'http' };
    let body = null;
    try { body = await res.json(); } catch { return { ok: false, reason: 'http' }; }
    if (!body || !body.access_token) return { ok: false, reason: 'http' };
    this.applyTokenResponse(body, { remember: true });
    return { ok: true };
  }
  async revokeProxySession() {
    await this.hydrateProxySession();
    const session = this.proxySessionToken;
    const base = this.proxyBase;
    this.proxySessionToken = '';
    this.proxyBase = DEFAULT_PROXY_BASE;
    clearProxySession();
    if (session) {
      try {
        await fetch(proxyUrl(base, '/revoke'), {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + session, 'Content-Type': 'application/json' },
        });
      } catch {}
    }
    await clearProxySessionEverywhere();
  }

  // Prefer the persistent proxy when a session is saved. GIS prompt:'none' is the fallback.
  // GIS token client: no refresh token in the browser. prompt:'none' asks Google for a new
  // access token from the existing Google session, with no account picker or consent screen.
  silentRefresh() {
    if (this.hasValidToken() && tokenFresh(this.token, this.tokenExpiry)) return Promise.resolve(true);
    if (this._silent) return this._silent;
    this._silent = (async () => {
      await this.hydrateProxySession();
      if (this.hasAccountTokens()) {
        // Keep a Google token that can edit for its last minutes; the account token may not have that access.
        if (this.hasEditAccess() && !this.isAccountToken()) return true;
        const r = await this.accountRefresh();
        if (r.ok) return true;
        if (r.reason === 'http' && !this.hasProxySession()) return this.hasValidToken();
      }
      if (this.hasProxySession()) {
        const r = await this.proxyRefresh();
        if (r.ok) return true;
        // Offline or a proxy blip: keep the session so the next online launch can refresh.
        if (r.reason === 'network' || r.reason === 'http') return this.hasValidToken();
      }
      if (!this.isConfigured() || !this.consented()) return this.hasValidToken();
      try { await this.connect({ silent: true }); } catch {}
      return this.hasValidToken();
    })().finally(() => { this._silent = null; });
    return this._silent;
  }

  // Reuse a stored token when it is still valid; otherwise try a silent refresh before any prompt.
  async restoreSession() {
    await this.hydrateProxySession();
    if (this.hasValidToken() && tokenFresh(this.token, this.tokenExpiry)) return true;
    if (this.hasValidToken() && !this.consented()) return true;
    this.authRestoring = !this.hasValidToken();
    try {
      if (this.hasValidToken()) { this.silentRefresh().catch(() => {}); return true; }
      if (!this.consented()) return false;
      await this.silentRefresh();
      return this.hasValidToken();
    } finally {
      this.authRestoring = false;
      this.dispatchEvent(new Event('authchange'));
    }
  }

  async ensureAuth() {
    await this.hydrateProxySession();
    if (this.hasValidToken() && tokenFresh(this.token, this.tokenExpiry)) return true;
    if (this.hasValidToken()) { this.silentRefresh().catch(() => {}); return true; }
    await this.silentRefresh();
    return this.hasValidToken();
  }

  // Incremental consent for editing (call from a tap so the Google window can open).
  async requestEditAccess() {
    await this.connect({ scope: this.scopes() + ' ' + EDIT_SCOPE, prompt: '' });
    if (!this.hasEditAccess()) throw new EditAccessError();
    return true;
  }

  // Remember which Google account signed in (kept only on this device) for the next reconnect.
  async rememberAccount() {
    try {
      const r = await this.json(API + '/about?fields=user(emailAddress)', {}, { retries: 1 });
      const email = r && r.user && r.user.emailAddress;
      if (email) localStorage.setItem(HINT_KEY, email);
    } catch {}
  }

  disconnect() {
    // Revoking an account token at Google would cut off the shared server grant on every device.
    const t = this.isAccountToken() ? null : this.token;
    if (this._accountTokens) this.setAccountOff(true);
    try { localStorage.removeItem(HINT_KEY); } catch {}
    this.revokeProxySession().catch(() => {});
    this.clearToken();
    try { if (t && window.google) window.google.accounts.oauth2.revoke(t, () => {}); } catch {}
  }
  async disconnectProxy() {
    if (this._accountTokens) this.setAccountOff(true);
    await this.revokeProxySession();
    this.clearToken();
  }
  clearToken() {
    this.token = null; this.tokenExpiry = 0;
    clearTimeout(this._refreshTimer);
    try { sessionStorage.removeItem(TOKEN_KEY); } catch {}
    clearStoredToken(localStorage);
    this.dispatchEvent(new Event('authchange'));
  }

  async request(url, opts = {}, { signal, retries = 5, retriedAuth = false } = {}) {
    for (let attempt = 0; ; attempt++) {
      if (!this.hasValidToken()) {
        const ok = await this.ensureAuth();
        if (!ok) { this.dispatchEvent(new Event('authrequired')); throw new AuthRequiredError(); }
      } else if (this.needsSilentRefresh()) {
        this.silentRefresh().catch(() => {});
      }
      let res;
      try {
        const method = String((opts && opts.method) || 'GET').toUpperCase();
        const cache = opts.cache || (method === 'GET' ? 'no-store' : undefined);
        res = await fetch(url, { ...opts, cache, signal, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + this.token } });
      } catch (e) {
        if ((signal && signal.aborted) || (e && e.name === 'AbortError')) throw e;
        if (attempt < retries && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          await abortableSleep(backoffDelay(attempt), signal);
          continue;
        }
        throw e;
      }
      if (res.status === 401) {
        if (!retriedAuth) {
          this._forceFresh = this.isAccountToken();
          this._accountFailedAt = 0;
          this.token = null; this.tokenExpiry = 0;
          const ok = await this.silentRefresh();
          if (ok) return this.request(url, opts, { signal, retries, retriedAuth: true });
        }
        this.clearToken();
        this.dispatchEvent(new Event('authrequired'));
        throw new AuthRequiredError();
      }
      let retryable = res.status === 429 || res.status >= 500;
      if (res.status === 403) {
        const txt = await res.clone().text().catch(() => '');
        if (/rateLimitExceeded|userRateLimitExceeded/.test(txt)) retryable = true;
      }
      if (retryable && attempt < retries) { await abortableSleep(backoffDelay(attempt), signal); continue; }
      if (!res.ok) throw new DriveError(res.status, (await res.text().catch(() => '')).slice(0, 300) || 'Drive error ' + res.status);
      return res;
    }
  }
  async json(url, opts, o) { return (await this.request(url, opts, o)).json(); }

  async listAll(qs, fields = 'id,name,size,createdTime,modifiedTime,md5Checksum,mimeType', extra = '') {
    const out = []; let pageToken = '';
    do {
      const u = API + '/files?q=' + encodeURIComponent(qs) + '&pageSize=1000&fields=' + encodeURIComponent('nextPageToken,files(' + fields + ')') + extra + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
      const r = await this.json(u);
      out.push(...(r.files || [])); pageToken = r.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  async getIndexMeta() {
    const files = await this.listAll("'" + q(this.folderId) + "' in parents and name = '" + INDEX_NAME + "' and trashed = false");
    files.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
    return files[0] || null;
  }
  async downloadJson(id, signal, { cacheBust = false } = {}) {
    const bust = cacheBust ? '&cb=' + Date.now() : '';
    return this.json(API + '/files/' + encodeURIComponent(id) + '?alt=media' + bust, { cache: 'no-store' }, { signal });
  }
  async fetchAudio(fileId, signal, opts = {}) {
    const onProgress = opts && opts.onProgress;
    const retries = 2;
    for (let attempt = 0; ; attempt++) {
      const res = await this.request(API + '/files/' + encodeURIComponent(fileId) + '?alt=media', {}, { signal, retries: 3 });
      try {
        const blob = await readAudioBlob(res, onProgress, signal);
        return await preparePlayableBlob(blob, { filename: (opts && opts.filename) || '', allowSmall: !!(opts && opts.allowSmall) });
      } catch (e) {
        if ((signal && signal.aborted) || (e && (e.name === 'AbortError' || e.name === 'AuthRequiredError'))) throw e;
        if (attempt < retries && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          await abortableSleep(backoffDelay(attempt), signal);
          continue;
        }
        throw e;
      }
    }
  }
  // Bytes start..end (inclusive) of a file, via an HTTP Range request. Resolves to fewer bytes near the end of the file.
  async fetchRange(fileId, start, end, signal) {
    let res;
    try { res = await this.request(API + '/files/' + encodeURIComponent(fileId) + '?alt=media', { headers: { Range: 'bytes=' + start + '-' + end } }, { signal, retries: 2 }); }
    catch (e) { if (e && e.name === 'DriveError' && e.status === 416) return new Uint8Array(0); throw e; }
    if (res.status === 206 || !res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
    // The server ignored Range (200 with the whole file): read only what we need, then stop the download.
    const rd = res.body.getReader(); const out = new Uint8Array(end - start + 1); let pos = 0, n = 0;
    while (n < out.length) {
      const { done, value } = await rd.read(); if (done) break;
      const from = Math.max(0, start - pos);
      if (from < value.length) { const chunk = value.subarray(from, from + out.length - n); out.set(chunk, n); n += chunk.length; }
      pos += value.length;
    }
    try { await rd.cancel(); } catch {}
    return out.subarray(0, n);
  }
  // Always the current file from Drive (never a cached copy): the base for an edit.
  async fetchAudioForEdit(fileId, signal) {
    const res = await this.request(API + '/files/' + encodeURIComponent(fileId) + '?alt=media', { cache: 'no-store' }, { signal, retries: 3 });
    return new Uint8Array(await res.arrayBuffer());
  }
  editError(e) {
    if (e && e.name === 'DriveError' && e.status === 403 && /insufficient|scope/i.test(e.message)) {
      localStorage.removeItem(EDIT_KEY); this.grantedScopes = this.grantedScopes.replace(EDIT_SCOPE, '');
      return new EditAccessError();
    }
    return e;
  }
  // Replace a song's content in place: same file, same ID, same name.
  async updateAudio(fileId, bytes) {
    try {
      return await this.json(UPLOAD + '/files/' + encodeURIComponent(fileId) + '?uploadType=media&fields=id,size,md5Checksum,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'audio/mpeg' }, body: new Blob([bytes], { type: 'audio/mpeg' }) }, { retries: 3 });
    } catch (e) { throw this.editError(e); }
  }
  // Delete for real: move the song file to Drive trash (recoverable there for 30 days).
  // A 404 means the file is already gone, which is the same end state, so it counts as done.
  async trashFile(fileId) {
    try {
      return await this.json(API + '/files/' + encodeURIComponent(fileId) + '?fields=id,trashed', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trashed: true }),
      });
    } catch (e) {
      if (e && e.name === 'DriveError' && e.status === 404) return { id: fileId, trashed: true, alreadyGone: true };
      throw this.editError(e);
    }
  }
  async writeIndex(id, obj) {
    try {
      return await this.json(UPLOAD + '/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id,md5Checksum,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj, null, 1) }, { retries: 3 });
    } catch (e) { throw this.editError(e); }
  }
  // Thumbnail markers: appProperties of every library MP3 (one listing, no file contents).
  async listThumbState() {
    if (!this.mp3FolderId) await this.listMp3Files();
    const files = await this.listAll("'" + q(this.mp3FolderId || this.folderId) + "' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3')", 'id,name,mimeType,appProperties');
    return files.filter((x) => /\.mp3$/i.test(x.name) || /^audio\//.test(x.mimeType || ''));
  }
  // Metadata only: sets the Drive thumbnail and the marker. The file's content and id stay as they are.
  async setThumbnail(fileId, { image, mimeType, hash }) {
    try {
      return await this.json(API + '/files/' + encodeURIComponent(fileId) + '?fields=id,appProperties', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentHints: { thumbnail: { image, mimeType } }, appProperties: { mmThumb: hash } }),
      });
    } catch (e) { throw this.editError ? this.editError(e) : e; }
  }

  async listMp3Files() {
    if (!this.mp3FolderId) {
      const f = await this.listAll("'" + q(this.folderId) + "' in parents and name = 'MP3s' and mimeType = 'application/vnd.google-apps.folder' and trashed = false", 'id,name');
      this.mp3FolderId = f[0] ? f[0].id : this.folderId;
    }
    const files = await this.listAll("'" + q(this.mp3FolderId) + "' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3')");
    return files.filter((x) => /\.mp3$/i.test(x.name) || /^audio\//.test(x.mimeType || ''));
  }

  // App-owned JSON files (player-state.json, library-extra.json) live in the music folder
  // (created by this app, so drive.file can rewrite them) or in appDataFolder as a fallback.
  async findAppFile(name, idKey, { fresh = false } = {}) {
    const cached = fresh ? '' : localStorage.getItem(idKey);
    if (cached) {
      try {
        const m = await this.json(API + '/files/' + encodeURIComponent(cached) + '?fields=id,modifiedTime,md5Checksum,trashed&cb=' + Date.now());
        if (!m.trashed) return m;
      } catch (e) { if (e.name === 'AuthRequiredError') throw e; }
      localStorage.removeItem(idKey);
    }
    const files = this.useAppData
      ? await this.listAll("name = '" + name + "' and trashed = false", 'id,modifiedTime,md5Checksum', '&spaces=appDataFolder')
      : await this.listAll("'" + q(this.folderId) + "' in parents and name = '" + name + "' and trashed = false", 'id,modifiedTime,md5Checksum');
    files.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
    if (files[0]) localStorage.setItem(idKey, files[0].id);
    return files[0] || null;
  }
  async writeAppFile(name, idKey, obj, id) {
    const body = JSON.stringify(obj);
    if (id) {
      return this.json(UPLOAD + '/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
    }
    const boundary = 'dmp' + Math.random().toString(36).slice(2);
    const meta = { name, mimeType: 'application/json', parents: [this.useAppData ? 'appDataFolder' : this.folderId] };
    const multipart = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + boundary + '--';
    try {
      const r = await this.json(UPLOAD + '/files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: multipart });
      localStorage.setItem(idKey, r.id);
      return r;
    } catch (e) {
      if (e.name === 'DriveError' && (e.status === 403 || e.status === 404) && !this.useAppData) {
        // Folder create refused with drive.file: fall back to the hidden appDataFolder (needs one reconnect).
        localStorage.setItem(APPDATA_KEY, '1');
        this.clearToken();
        throw new AuthRequiredError('Reconnect once to finish setting up sync storage');
      }
      throw e;
    }
  }
  getStateMeta() { return this.findAppFile(STATE_NAME, STATE_ID_KEY); }
  async readState(id) { return this.downloadJson(id); }
  writeState(state, id) { return this.writeAppFile(STATE_NAME, STATE_ID_KEY, state, id); }
  getExtraMeta(opts) { return this.findAppFile(EXTRA_NAME, EXTRA_ID_KEY, opts); }
  async readExtra(id, opts) { return this.downloadJson(id, undefined, opts); }
  writeExtra(obj, id) { return this.writeAppFile(EXTRA_NAME, EXTRA_ID_KEY, obj, id); }

  // exporter-status.json is written by the Surface exporter into the same folder as library-extra.json.
  // drive.readonly can list and download it. Always look it up fresh so a heartbeat is never stale from cache.
  async getExporterStatusMeta() {
    const files = this.useAppData
      ? await this.listAll("name = '" + EXPORTER_STATUS_NAME + "' and trashed = false", 'id,modifiedTime,md5Checksum', '&spaces=appDataFolder')
      : await this.listAll("'" + q(this.folderId) + "' in parents and name = '" + EXPORTER_STATUS_NAME + "' and trashed = false", 'id,modifiedTime,md5Checksum');
    files.sort((a, b) => String(b.modifiedTime).localeCompare(String(a.modifiedTime)));
    return files[0] || null;
  }
  async readExporterStatus(id) { return this.downloadJson(id, undefined, { cacheBust: true }); }
  getExporterCommandMeta() { return this.findAppFile(EXPORTER_COMMAND_NAME, EXPORTER_COMMAND_ID_KEY, { fresh: true }); }
  // Create or update exporter-command.json in the music folder. Unlike player-state, a refused write
  // must not flip the library into appDataFolder: the Surface exporter only watches the music folder.
  async writeExporterCommand(obj, id) {
    const body = JSON.stringify(obj);
    if (id) {
      const r = await this.json(UPLOAD + '/files/' + encodeURIComponent(id) + '?uploadType=media&fields=id,modifiedTime', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body });
      localStorage.setItem(EXPORTER_COMMAND_ID_KEY, id);
      return r;
    }
    const boundary = 'dmp' + Math.random().toString(36).slice(2);
    const meta = { name: EXPORTER_COMMAND_NAME, mimeType: 'application/json', parents: [this.useAppData ? 'appDataFolder' : this.folderId] };
    const multipart = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) + '\r\n--' + boundary + '\r\nContent-Type: application/json\r\n\r\n' + body + '\r\n--' + boundary + '--';
    const r = await this.json(UPLOAD + '/files?uploadType=multipart&fields=id,modifiedTime', { method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + boundary }, body: multipart });
    localStorage.setItem(EXPORTER_COMMAND_ID_KEY, r.id);
    return r;
  }
}
