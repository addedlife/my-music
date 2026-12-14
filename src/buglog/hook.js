// "Sender with a hook to MusicMan" — same route as the Shamash buglog:
//   POST <routine webhook URL>   Authorization: Bearer <routine key>   JSON body { source, count, ids, ... }
// Shamash keeps the URL + key server-side (it has a backend). This app has none and its code is public, so the
// URL + key are runtime config pasted into THIS device's storage (never in the repo, never in the setup link).
import { REPO, APP_NAME } from './handoff.js';
import { statusId } from './model.js';

export const HOOK_KEY = 'dmp:buglogHook';
export function getHook(storage = globalThis.localStorage) {
  try { const h = JSON.parse(storage.getItem(HOOK_KEY) || 'null'); return h && h.url && h.key ? { url: String(h.url).trim(), key: String(h.key).trim() } : null; } catch { return null; }
}
export function saveHook({ url = '', key = '' } = {}, storage = globalThis.localStorage) {
  const u = String(url).trim(); const k = String(key).trim();
  if (!u && !k) { storage.removeItem(HOOK_KEY); return null; }
  storage.setItem(HOOK_KEY, JSON.stringify({ url: u, key: k })); return { url: u, key: k };
}
export const maskKey = (k) => (k ? '••••' + String(k).slice(-4) : '');
export const validHookUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:'; } catch { return false; } };

/** Which tickets a send covers: the given ids, else every unresolved one. */
export function pickOpen(bugs, ids) {
  const list = Array.isArray(bugs) ? bugs : [];
  return ids ? list.filter((b) => ids.includes(b.id)) : list.filter((b) => statusId(b) === 'unresolved');
}

/** Tagged so MusicMan knows it is the my-music app, not Shamash. */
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
  not_configured: 'the MusicMan hook is not set up on this device. The webhook URL and key are saved separately on each device, so open the log ⋯ menu → MusicMan hook and paste them again here',
  bad_key: 'the routine refused the hook key — paste it again in the MusicMan hook settings',
  not_found: 'the hook address was not found — check it in the MusicMan hook settings',
  paused: 'the routine is paused',
  rate_limited: 'MusicMan is busy right now',
  timeout: 'MusicMan did not answer in time',
  unreachable: 'MusicMan could not be reached (offline, or the hook blocks browsers)',
  offline: 'this device is offline',
  failed: 'MusicMan turned it down',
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
export async function sendToMusicMan(payload, { hook = getHook(), fetchImpl = globalThis.fetch, timeoutMs = 15000, online = () => globalThis.navigator ? navigator.onLine !== false : true } = {}) {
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
