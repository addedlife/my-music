// The bug log's data: local-first (IndexedDB), merged with a Drive file when online.
// Pure merge logic is exported for tests; BugStore is the stateful wrapper.
import { appendNote, noteKey, OWNER } from './notes.js';
import { statusId } from './model.js';
import { getHookRecord, applyHookRecord, mergeHook } from './hook.js';
import { getMusicManagerHookRecord, applyMusicManagerHookRecord, mergeMusicManagerHook } from '../upmaster/hook.js';
import { getUpmasterJobs, applyUpmasterJobs, mergeUpmasterJobs } from '../upmaster/status.js';

export const SCHEMA = 'my-music-buglog/1';
const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
export function newId(rand = (n) => { const a = new Uint8Array(n); (globalThis.crypto || { getRandomValues: (x) => x.map(() => Math.random() * 256) }).getRandomValues(a); return a; }) {
  return Array.from(rand(20), (b) => ID_CHARS[b % ID_CHARS.length]).join('');
}

const noteSig = (n) => noteKey(n) + '|' + (n && n.text);
export function unionNotes(a = [], b = []) {
  const seen = new Map();
  for (const n of [...a, ...b]) { if (n && !seen.has(noteSig(n))) seen.set(noteSig(n), n); }
  return [...seen.values()].sort((x, y) => (noteKey(x) || 0) - (noteKey(y) || 0));
}
const unionShots = (a = [], b = []) => {
  const m = new Map();
  for (const s of [...a, ...b]) { if (!s || !s.name) continue; const cur = m.get(s.name); m.set(s.name, cur ? { ...cur, ...s, fileId: s.fileId || cur.fileId } : s); }
  return [...m.values()];
};

export function mergeBug(x, y) {
  if (!x) return y; if (!y) return x;
  const [win, lose] = (y.updatedAtMs || 0) > (x.updatedAtMs || 0) ? [y, x] : [x, y];
  const out = { ...lose, ...win, notes: unionNotes(x.notes, y.notes), attachments: unionShots(x.attachments, y.attachments) };
  if (!out.attachments.length) delete out.attachments;
  if (x.sentAtMs || y.sentAtMs) out.sentAtMs = Math.max(x.sentAtMs || 0, y.sentAtMs || 0);
  return out;
}

export function mergeLogs(a, b) {
  const deleted = { ...(a.deleted || {}) };
  for (const [k, v] of Object.entries(b.deleted || {})) deleted[k] = Math.max(deleted[k] || 0, v);
  const map = new Map();
  for (const bug of [...(a.bugs || []), ...(b.bugs || [])]) { if (bug && bug.id) map.set(bug.id, mergeBug(map.get(bug.id), bug)); }
  for (const [id, at] of Object.entries(deleted)) { const bug = map.get(id); if (bug && at >= (bug.updatedAtMs || bug.createdAtMs || 0)) map.delete(id); }
  const bugs = [...map.values()].sort((p, q) => (q.createdAtMs || 0) - (p.createdAtMs || 0));
  const hook = mergeHook(a.hook, b.hook);
  const musicManagerHook = mergeMusicManagerHook(a.musicManagerHook, b.musicManagerHook);
  const upmasterJobs = mergeUpmasterJobs(a.upmasterJobs, b.upmasterJobs);
  const hasJobs = Object.keys(upmasterJobs).length > 0;
  return { bugs, deleted, ...(hook ? { hook } : {}), ...(musicManagerHook ? { musicManagerHook } : {}), ...(hasJobs ? { upmasterJobs } : {}) };
}

export function toRemote(log, { appVersion = '' } = {}) {
  return {
    schema: SCHEMA, app: 'MusicMan', repo: 'addedlife/my-music', appVersion, updatedAtMs: Date.now(),
    howToUse: 'Tickets filed in the MusicMan app. To answer: append to a ticket\'s notes ({at, atMs, text}) and set updatedAtMs to now. To close: add a note, set status "resolved", verifiedBy, verifiedAtMs and updatedAtMs. Never replace the notes array.',
    bugs: log.bugs, deleted: log.deleted || {}, ...(log.hook ? { hook: log.hook } : {}), ...(log.musicManagerHook ? { musicManagerHook: log.musicManagerHook } : {}), ...(log.upmasterJobs && Object.keys(log.upmasterJobs).length ? { upmasterJobs: log.upmasterJobs } : {}),
  };
}
const canon = (log) => JSON.stringify({ b: log.bugs, d: log.deleted || {}, h: log.hook || null, mm: log.musicManagerHook || null, uj: log.upmasterJobs || {} });

export function makeBug({ text, type = 'bug', context = null, attachments = [], now = Date.now(), id = newId() }) {
  const t = String(text || '').trim();
  if (!t) return null;
  const bug = { id, text: t, type: type === 'idea' ? 'idea' : 'bug', status: 'unresolved', createdAtMs: now, updatedAtMs: now, notes: [], source: 'my-music' };
  if (context) bug.context = context;
  if (attachments.length) bug.attachments = attachments;
  return bug;
}

export class BugStore extends EventTarget {
  constructor({ load, save }) { super(); this._load = load; this._save = save; this.bugs = []; this.deleted = {}; this.pending = false; this.lastSyncMs = 0; this.syncState = 'idle'; this.syncError = ''; this._syncing = null; }
  async init() {
    const s = (await this._load()) || {};
    this.bugs = Array.isArray(s.bugs) ? s.bugs : []; this.deleted = s.deleted || {}; this.pending = !!s.pending; this.lastSyncMs = s.lastSyncMs || 0;
    this._emit();
  }
  _emit() { this.dispatchEvent(new Event('change')); }
  async _persist() { try { await this._save({ bugs: this.bugs, deleted: this.deleted, pending: this.pending, lastSyncMs: this.lastSyncMs }); } catch (e) { console.warn('buglog save', e); } }
  _touch() { this.pending = true; this._persist(); this._emit(); this.dispatchEvent(new Event('dirty')); }
  get unresolved() { return this.bugs.filter((b) => statusId(b) === 'unresolved').length; }
  get(id) { return this.bugs.find((b) => b.id === id); }

  add(input) {
    const bug = makeBug(input); if (!bug) return null;
    this.bugs = [bug, ...this.bugs]; this._touch(); return bug;
  }
  update(id, patch) {
    const i = this.bugs.findIndex((b) => b.id === id); if (i < 0) return null;
    const next = { ...this.bugs[i], ...patch, updatedAtMs: Date.now() };
    this.bugs = this.bugs.map((b, j) => (j === i ? next : b)); this._touch(); return next;
  }
  addNote(id, text, opts = {}) {
    const b = this.get(id); if (!b || !String(text).trim()) return null;
    const by = opts.by || OWNER;
    const patch = { notes: appendNote(b.notes, String(text).trim(), { ...opts, by }) };
    // A reply from the owner on a resolved ticket reopens it: the coding side works the unresolved list.
    if (by === OWNER && statusId(b) === 'resolved' && opts.reopen !== false) { patch.status = 'unresolved'; patch.verifiedBy = null; patch.verifiedAtMs = null; }
    return this.update(id, patch);
  }
  resolve(id, note, verifiedBy = 'unverified') {
    const b = this.get(id); if (!b || !String(note).trim()) return null;
    const now = Date.now();
    return this.update(id, { status: 'resolved', verifiedBy, verifiedAtMs: now, notes: appendNote(b.notes, String(note).trim(), { verifiedBy, atMs: now }) });
  }
  setStatus(id, status) { return this.update(id, { status }); }
  remove(id) {
    if (!this.get(id)) return false;
    this.deleted = { ...this.deleted, [id]: Date.now() }; this.bugs = this.bugs.filter((b) => b.id !== id); this._touch(); return true;
  }
  markSent(ids, at = Date.now()) {
    const set = new Set(ids); this.bugs = this.bugs.map((b) => (set.has(b.id) ? { ...b, sentAtMs: at } : b)); this._touch();
  }

  /** remote = { find(): meta|null, read(id), write(obj, id), uploadShot?(name, blob), shotBlob?(name) } */
  sync(remote, { appVersion = '', shots = null } = {}) {
    if (this._syncing) return this._syncing;
    this.syncState = 'syncing'; this.syncError = ''; this._emit();
    this._syncing = (async () => {
      try {
        // 1) screenshots waiting for upload (the ticket keeps its local copy for thumbnails)
        if (shots && remote.uploadShot) {
          for (const b of this.bugs) for (const a of b.attachments || []) {
            if (a.fileId) continue;
            const blob = await shots.get(a.name); if (!blob) continue;
            const r = await remote.uploadShot(a.name, blob); a.fileId = r.id;
          }
        }
        // 2) merge with the remote log
        const meta = await remote.find();
        const localHook = getHookRecord();
        const localMmHook = getMusicManagerHookRecord();
        const localJobs = getUpmasterJobs();
        let merged = { bugs: this.bugs, deleted: this.deleted, ...(localHook ? { hook: localHook } : {}), ...(localMmHook ? { musicManagerHook: localMmHook } : {}), ...(Object.keys(localJobs).length ? { upmasterJobs: localJobs } : {}) };
        let remoteCanon = null;
        if (meta) {
          const r = await remote.read(meta.id);
          const rl = { bugs: Array.isArray(r && r.bugs) ? r.bugs : [], deleted: (r && r.deleted) || {}, ...(r && r.hook ? { hook: r.hook } : {}), ...(r && r.musicManagerHook ? { musicManagerHook: r.musicManagerHook } : {}), ...(r && r.upmasterJobs ? { upmasterJobs: r.upmasterJobs } : {}) };
          remoteCanon = canon(rl); merged = mergeLogs(merged, rl);
        }
        // Restore the winning hooks to this device, so a reload or a new device never asks for the key again.
        if (merged.hook) applyHookRecord(merged.hook);
        if (merged.musicManagerHook) applyMusicManagerHookRecord(merged.musicManagerHook);
        if (merged.upmasterJobs) applyUpmasterJobs(merged.upmasterJobs);
        this.bugs = merged.bugs; this.deleted = merged.deleted;
        if (!meta || canon(merged) !== remoteCanon) await remote.write(toRemote(merged, { appVersion }), meta ? meta.id : undefined);
        this.pending = false; this.lastSyncMs = Date.now(); this.syncState = 'ok';
        await this._persist();
        this._emit();
        return true;
      } catch (e) {
        this.syncState = e && e.name === 'AuthRequiredError' ? 'needs-signin' : 'error';
        this.syncError = (e && e.message) || 'Sync failed';
        this._emit(); return false;
      } finally { this._syncing = null; }
    })();
    return this._syncing;
  }
}
