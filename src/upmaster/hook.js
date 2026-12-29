// MusicManager AI webhook settings & Upmaster payload delivery.
// Mirrors src/buglog/hook.js: multiple saved MusicManager bot accounts, exactly ONE marked Live,
// stored in localStorage and synced via Drive bug-log.json (never hardcoded in the repo).
import { sendToHook, validHookUrl, maskKey } from '../buglog/hook.js';
import { sunoSongId, sunoSongUrl } from '../suno/songLink.js';

export const MM_HOOK_KEY = 'dmp:musicManagerHook';
export const DEFAULT_MM_ACCOUNT_NAME = 'MusicManager';
export const DEFAULT_MM_WEBHOOK_URL = 'https://api2.cursor.sh/automations/webhook/0e9a9b92-a933-5729-b38d-6e2e5a100bd2';
export const DEFAULT_UPMASTER_WORKFLOW = 'Reverb cleaner + music remaster in Suno v6.1 Wild';

export const UPMASTER_OPTIONS = [
  { id: 'general_upmaster', label: 'General Upmaster', desc: 'Default: reverb cleaner + 6.1 Wild remaster', defaultOn: true },
  { id: 'clean_reverb', label: 'Clean reverb', desc: 'More aggressive reverb & backwash removal pass', defaultOn: false },
  { id: 'perfect_meter', label: 'Perfect the meter', desc: 'Tighten lyric rhythm and syllable phrasing', defaultOn: false },
  { id: 'high_evocative_notes', label: 'Get more high evocative notes', desc: 'Lift vocal peaks and emotional intensity', defaultOn: false },
  { id: 'real_voice', label: 'MyVoice', desc: 'Sing it in your own voice, same tune, from your Shema Voice', defaultOn: false },
  { id: 'my_voice', label: 'HighHartz', desc: 'Sing it in the HighHartz high-cry Voice and push it harder', defaultOn: false },
  { id: 'pronunciation_realism', label: 'Improve pronunciation realism', desc: 'Cleaner, more natural vocal articulation', defaultOn: false },
];

const clean = (s) => String(s == null ? '' : s).trim();

export { validHookUrl, maskKey };

export function normalizeMusicManagerHookRecord(h) {
  if (!h || typeof h !== 'object') return null;
  const updatedAtMs = Number(h.updatedAtMs) || 0;
  let hooks = [];
  if (Array.isArray(h.hooks)) {
    const seen = new Set();
    h.hooks.forEach((x, i) => {
      if (!x || typeof x !== 'object') return;
      const url = clean(x.url), key = clean(x.key), name = clean(x.name);
      if (!url && !key && !name) return;
      let id = clean(x.id) || 'mm' + (i + 1);
      while (seen.has(id)) id += 'x';
      seen.add(id);
      hooks.push({ id, name: name || DEFAULT_MM_ACCOUNT_NAME, url, key });
    });
  } else if (clean(h.url) || clean(h.key)) {
    hooks = [{ id: 'mm1', name: clean(h.name) || DEFAULT_MM_ACCOUNT_NAME, url: clean(h.url), key: clean(h.key) }];
  }
  const wanted = clean(h.liveId);
  const liveId = hooks.some((x) => x.id === wanted) ? wanted : (hooks[0] ? hooks[0].id : '');
  return { v: 1, hooks, liveId, updatedAtMs };
}

/** The live MusicManager credential, only when both url and key are present. */
export function liveMusicManagerHookOf(rec) {
  if (!rec || !Array.isArray(rec.hooks)) return null;
  const h = rec.hooks.find((x) => x.id === rec.liveId) || null;
  return h && h.url && h.key ? h : null;
}

/** The live MusicManager account name for UI display (falls back to DEFAULT_MM_ACCOUNT_NAME). */
export function activeMusicManagerAccountName(rec) {
  if (!rec || !Array.isArray(rec.hooks)) return DEFAULT_MM_ACCOUNT_NAME;
  const h = rec.hooks.find((x) => x.id === rec.liveId) || rec.hooks[0] || null;
  return (h && clean(h.name)) || DEFAULT_MM_ACCOUNT_NAME;
}

export function getMusicManagerHookRecord(storage = globalThis.localStorage) {
  try { return normalizeMusicManagerHookRecord(JSON.parse(storage.getItem(MM_HOOK_KEY) || 'null')); } catch { return null; }
}

export function getMusicManagerHook(storage = globalThis.localStorage) {
  const h = liveMusicManagerHookOf(getMusicManagerHookRecord(storage));
  return h ? { id: h.id, name: h.name, url: h.url, key: h.key } : null;
}

export function applyMusicManagerHookRecord(record, storage = globalThis.localStorage) {
  const h = normalizeMusicManagerHookRecord(record);
  if (!h) return null;
  try { storage.setItem(MM_HOOK_KEY, JSON.stringify(h)); } catch {}
  return liveMusicManagerHookOf(h);
}

export function saveMusicManagerHookRecord(rec, storage = globalThis.localStorage, now = Date.now()) {
  const n = normalizeMusicManagerHookRecord({ ...(rec || {}), updatedAtMs: now });
  try { storage.setItem(MM_HOOK_KEY, JSON.stringify(n)); } catch {}
  return n;
}

export function newMusicManagerHookId(hooks = []) {
  const used = new Set(hooks.map((x) => x.id));
  let i = hooks.length + 1;
  while (used.has('mm' + i)) i++;
  return 'mm' + i;
}

/** Newest record wins, tombstones included. Either side may be missing. */
export function mergeMusicManagerHook(a, b) {
  const x = normalizeMusicManagerHookRecord(a);
  const y = normalizeMusicManagerHookRecord(b);
  if (!x) return y;
  if (!y) return x;
  return y.updatedAtMs > x.updatedAtMs ? y : x;
}

const UPMASTER_REASONS = {
  not_configured: 'No live MusicManager webhook key is saved yet. Add it in MusicManager webhook settings.',
  bad_key: 'MusicManager refused the webhook key — check it in MusicManager webhook settings.',
  not_found: 'The MusicManager webhook URL was not found — check it in MusicManager webhook settings.',
  paused: 'The MusicManager Upmaster routine is paused.',
  rate_limited: 'MusicManager is busy right now — try again in a moment.',
  timeout: 'MusicManager did not answer in time.',
  unreachable: 'MusicManager could not be reached.',
  offline: 'This device is offline.',
  failed: 'MusicManager turned down the request.',
};

export function upmasterReasonWords(reason, status) {
  const w = UPMASTER_REASONS[reason] || UPMASTER_REASONS.failed;
  return reason === 'failed' && status ? w + ' (HTTP ' + status + ')' : w;
}

export function buildUpmasterPayload({
  track,
  stats = null,
  botAccount = DEFAULT_MM_ACCOUNT_NAME,
  selectedOptionIds = ['general_upmaster'],
  customInstructions = '',
  sentAt = new Date().toISOString(),
} = {}) {
  const t = track && typeof track === 'object' ? track : {};
  const st = stats && typeof stats === 'object' ? stats : {};
  const selectedSet = new Set(Array.isArray(selectedOptionIds) ? selectedOptionIds : []);
  const options = UPMASTER_OPTIONS
    .filter((o) => selectedSet.has(o.id))
    .map((o) => ({ id: o.id, label: o.label }));

  return {
    action: 'upmaster_song',
    source: 'my-music',
    app: 'MusicMan',
    botAccount: clean(botAccount) || DEFAULT_MM_ACCOUNT_NAME,
    song: {
      title: String(t.title || ''),
      lyrics: String(t.lyrics || ''),
      style: String(t.style || ''),
      sunoId: sunoSongId(t),
      sunoUrl: sunoSongUrl(t),
      driveFileId: String(t.fileId || ''),
      model: String(t.model || ''),
      archive: String(t.archive || ''),
      instrumental: !!t.instrumental,
      rating: Number(st.rating) || 0,
      liked: !!st.liked,
      plays: Number(st.plays) || 0,
      duration: Number(t.duration) || 0,
      durationText: String(t.durationText || ''),
      notes: String(st.notes || ''),
    },
    options,
    aggressiveReverbPass: selectedSet.has('clean_reverb'),
    defaultWorkflow: DEFAULT_UPMASTER_WORKFLOW,
    customInstructions: clean(customInstructions),
    rules: {
      keepGenreAndRhythmUnlessSpecified: true,
      neverFemaleVocals: true,
    },
    sentAt,
  };
}

export async function sendUpmasterWebhook(payload, {
  hook = getMusicManagerHook(),
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  online = () => (globalThis.navigator ? navigator.onLine !== false : true),
} = {}) {
  return sendToHook(payload, { hook, fetchImpl, timeoutMs, online });
}
