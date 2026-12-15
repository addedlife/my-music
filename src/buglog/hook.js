// "Send": the sender that hands tickets to the fixer, same route as the Shamash buglog:
//   POST <routine webhook URL>   Authorization: Bearer <routine key>   JSON body { source, count, ids, ... }
// Shamash keeps the URL + key server-side (it has a backend). This app has none and its code is public, so every URL + key
// is runtime config, pasted once and then synced in the owner's private Drive bug-log.json so every signed-in device has
// it (never in the repo, never in the setup link). Several bot credentials can be saved. Exactly ONE is live, and Send
// uses that one. Muse has no webhook: when Muse is live, Send also opens an email draft to the saved Muse address.
import { REPO, APP_NAME } from './handoff.js';
import { statusId } from './model.js';

export const HOOK_KEY = 'dmp:buglogHook';
export const DEFAULT_HOOK_NAME = 'CodeGeek';

const clean = (s) => String(s == null ? '' : s).trim();
export const validEmail = (s) => /^[^\s@<>,;:"()]+@[^\s@<>,;:"()]+\.[^\s@<>,;:"()]+$/.test(clean(s));

// The record carries updatedAtMs so it can sync through Drive bug-log.json: saved once on any device, it follows the
// owner's Drive sign-in to every device. Removing every credential writes a tombstone (no hooks, newer updatedAtMs) so
// the removal wins the merge too. A record from an older copy of the app ({url, key, updatedAtMs}) reads as one
// credential. The live credential's url and key are also mirrored at the top level, which keeps an older copy working.
// Keys are never logged.
export function normalizeHookRecord(h) {
  if (!h || typeof h !== 'object') return null;
  const updatedAtMs = Number(h.updatedAtMs) || 0;
  let hooks = [];
  if (Array.isArray(h.hooks)) {
    const seen = new Set();
    h.hooks.forEach((x, i) => {
      if (!x || typeof x !== 'object') return;
      const url = clean(x.url), key = clean(x.key); if (!url && !key) return;
      let id = clean(x.id) || 'h' + (i + 1); while (seen.has(id)) id += 'x'; seen.add(id);
      hooks.push({ id, name: clean(x.name) || DEFAULT_HOOK_NAME, url, key });
    });
  } else if (clean(h.url) || clean(h.key)) hooks = [{ id: 'h1', name: DEFAULT_HOOK_NAME, url: clean(h.url), key: clean(h.key) }];
  const wanted = clean(h.liveId);
  const liveId = hooks.some((x) => x.id === wanted) ? wanted : (hooks[0] ? hooks[0].id : '');
  const m = h.muse && typeof h.muse === 'object' ? h.muse : {};
  const rec = { v: 2, hooks, liveId, muse: { live: m.live === true, email: clean(m.email) }, updatedAtMs };
  const live = liveHookOf(rec);
  rec.url = live ? live.url : ''; rec.key = live ? live.key : '';
  return rec;
}
/** The live credential, only when it is complete. */
export function liveHookOf(rec) {
  if (!rec || !Array.isArray(rec.hooks)) return null;
  const h = rec.hooks.find((x) => x.id === rec.liveId) || null;
  return h && h.url && h.key ? h : null;
}
export function getHookRecord(storage = globalThis.localStorage) {
  try { return normalizeHookRecord(JSON.parse(storage.getItem(HOOK_KEY) || 'null')); } catch { return null; }
}
/** The live credential as { url, key }, or null. */
export function getHook(storage = globalThis.localStorage) {
  const h = liveHookOf(getHookRecord(storage));
  return h ? { url: h.url, key: h.key } : null;
}
export function applyHookRecord(record, storage = globalThis.localStorage) {
  const h = normalizeHookRecord(record);
  if (!h) return null;
  try { storage.setItem(HOOK_KEY, JSON.stringify(h)); } catch {}
  const live = liveHookOf(h);
  return live ? { url: live.url, key: live.key } : null;
}
/** Saves the whole record ({ hooks, liveId, muse }) with a fresh stamp. */
export function saveHookRecord(rec, storage = globalThis.localStorage, now = Date.now()) {
  const n = normalizeHookRecord({ ...(rec || {}), updatedAtMs: now });
  try { storage.setItem(HOOK_KEY, JSON.stringify(n)); } catch {}
  return n;
}
/** One credential in, one credential live (it replaces the live one). {} removes every credential, Muse settings stay. */
export function saveHook({ url = '', key = '' } = {}, storage = globalThis.localStorage, now = Date.now()) {
  const cur = getHookRecord(storage) || { hooks: [], liveId: '', muse: { live: false, email: '' } };
  const u = clean(url), k = clean(key);
  if (!u && !k) { saveHookRecord({ hooks: [], liveId: '', muse: cur.muse }, storage, now); return null; }
  const live = cur.hooks.find((x) => x.id === cur.liveId);
  const hooks = live ? cur.hooks.map((x) => (x === live ? { ...x, url: u, key: k } : x)) : [{ id: 'h1', name: DEFAULT_HOOK_NAME, url: u, key: k }];
  saveHookRecord({ hooks, liveId: live ? live.id : hooks[0].id, muse: cur.muse }, storage, now);
  return u && k ? { url: u, key: k } : null;
}
export function newHookId(hooks = []) {
  const used = new Set(hooks.map((x) => x.id)); let i = hooks.length + 1;
  while (used.has('h' + i)) i++;
  return 'h' + i;
}
/** Newest record wins, tombstones included. Either side may be missing. */
export function mergeHook(a, b) {
  const x = normalizeHookRecord(a); const y = normalizeHookRecord(b);
  if (!x) return y; if (!y) return x;
  return y.updatedAtMs > x.updatedAtMs ? y : x;
}
export const maskKey = (k) => (k ? '••••' + String(k).slice(-4) : '');
export const validHookUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:'; } catch { return false; } };

/** Which tickets a send covers: the given ids, else every unresolved one. */
export function pickOpen(bugs, ids) {
  const list = Array.isArray(bugs) ? bugs : [];
  return ids ? list.filter((b) => ids.includes(b.id)) : list.filter((b) => statusId(b) === 'unresolved');
}

/** Tagged so the fixer knows it is the my-music app, not Shamash. */
export function buildPayload(bugs, { ids = null, appVersion = '', logFileId = '' } = {}) {
  const picked = pickOpen(bugs, ids);
  return {
    source: 'my-music', app: APP_NAME, repo: REPO, by: 'owner', event: 'buglog.run',
    count: picked.length, ids: picked.map((b) => String(b.id)).slice(0, 200), appVersion,
    logFile: { name: 'bug-log.json', id: logFileId || undefined },
    tickets: picked.slice(0, 50).map((b) => ({ id: b.id, type: b.type, text: b.text, createdAtMs: b.createdAtMs, context: b.context || undefined, notes: (b.notes || []).slice(-5) })),
  };
}

const REASON_WORDS = {
  not_configured: 'no bot credential is saved yet. Add one once in Send settings and it follows your Drive sign-in to every device',
  bad_key: 'the routine refused the hook key — paste it again in Send settings',
  not_found: 'the hook address was not found — check it in Send settings',
  paused: 'the routine is paused',
  rate_limited: 'the fixer is busy right now',
  timeout: 'the fixer did not answer in time',
  unreachable: 'the fixer could not be reached (offline, or the hook blocks browsers)',
  offline: 'this device is offline',
  failed: 'the fixer turned it down',
};
export const reasonWords = (reason, status) => { const w = REASON_WORDS[reason] || REASON_WORDS.failed; return reason === 'failed' && status ? w + ' (HTTP ' + status + ')' : w; };

export function classify(status) {
  if (status >= 200 && status < 300) return { ok: true };
  if (status === 401 || status === 403) return { ok: false, reason: 'bad_key' };
  if (status === 404) return { ok: false, reason: 'not_found' };
  if (status === 409 || status === 423) return { ok: false, reason: 'paused' };
  if (status === 429) return { ok: false, reason: 'rate_limited' };
  return { ok: false, reason: 'failed' };
}

/** One try, no retry — a retried webhook is a second run. Never logs the URL or key.
 *  Resolves { ok, status, unconfirmed? }: unconfirmed = the browser could not read the reply (see the catch below). */
export async function sendToHook(payload, { hook = getHook(), fetchImpl = globalThis.fetch, timeoutMs = 15000, online = () => globalThis.navigator ? navigator.onLine !== false : true } = {}) {
  if (!hook) return { ok: false, reason: 'not_configured' };
  if (!online()) return { ok: false, reason: 'offline' };
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(hook.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + hook.key }, body: JSON.stringify(payload), signal: ctl.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    return { status: res.status, ...classify(res.status) };
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: false, status: 0, reason: 'timeout' };
    // The webhook answers the browser's preflight but its POST reply carries no Access-Control-Allow-Origin header, so the
    // browser delivers the request and then refuses to let the page read the answer: fetch throws a TypeError. While we are
    // online that means "sent, answer unreadable", NOT "failed": count it as sent and never queue a retry (a retry is a second run).
    if (online()) return { ok: true, status: 0, unconfirmed: true };
    return { ok: false, status: 0, reason: 'offline' };
  }
  finally { clearTimeout(timer); }
}
