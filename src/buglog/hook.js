// "Sender with a hook to CodeGeek" — same route as the Shamash buglog:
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

/** Tagged so CodeGeek knows it is the my-music app, not Shamash. */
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
  not_configured: 'the CodeGeek hook is not set up on this device (log ⋯ menu → CodeGeek hook)',
  bad_key: 'the routine refused the hook key — paste it again in the CodeGeek hook settings',
  not_found: 'the hook address was not found — check it in the CodeGeek hook settings',
  paused: 'the routine is paused',
  rate_limited: 'CodeGeek is busy right now',
  timeout: 'CodeGeek did not answer in time',
  unreachable: 'CodeGeek could not be reached (offline, or the hook blocks browsers)',
  offline: 'this device is offline',
  failed: 'CodeGeek turned it down',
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

/** One try, no retry — a retried webhook is a second run. Never logs the URL or key. */
export async function sendToCodeGeek(payload, { hook = getHook(), fetchImpl = globalThis.fetch, timeoutMs = 15000, online = () => globalThis.navigator ? navigator.onLine !== false : true } = {}) {
  if (!hook) return { ok: false, reason: 'not_configured' };
  if (!online()) return { ok: false, reason: 'offline' };
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(hook.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + hook.key }, body: JSON.stringify(payload), signal: ctl.signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
    return { status: res.status, ...classify(res.status) };
  } catch (e) { return { ok: false, status: 0, reason: e && e.name === 'AbortError' ? 'timeout' : 'unreachable' }; }
  finally { clearTimeout(timer); }
}
