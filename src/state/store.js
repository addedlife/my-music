import { createEmptyState, getTrackStats } from './crdt.js';
import * as idb from '../storage/idb.js';
import { buildSearchString, formatDuration, resolveModel } from '../utils/normalize.js';
import { mergeDeleted, deletedIdSet } from '../drive/adapter.js';

const listeners = new Map();

export const store = {
  tracks: [], byId: new Map(), search: new Map(),
  state: createEmptyState(), deviceId: '',
  offline: new Set(), downloading: new Set(), lruIds: new Set(),
  stale: new Set(), driveInfo: new Map(), // stale = offline copies that no longer match the Drive file; driveInfo = fileId -> { size, modifiedTime, md5, createdTime }
  extraTracks: [], deleted: [], deletedIds: new Set(), indexMeta: null, overrides: new Map(), rawIndex: null, hasInstrumental: false,
  models: [], archives: [],

  on(evt, fn) { if (!listeners.has(evt)) listeners.set(evt, new Set()); listeners.get(evt).add(fn); return () => listeners.get(evt).delete(fn); },
  emit(evt, data) { for (const fn of listeners.get(evt) || []) { try { fn(data); } catch (e) { console.error(e); } } },

  // Deletion tombstones (see drive/adapter.js): merged newest-wins, applied by every setIndex.
  setDeleted(deleted) {
    this.deleted = mergeDeleted(this.deleted, deleted);
    this.deletedIds = deletedIdSet(this.deleted);
    return this.deleted;
  },

  setIndex(index, extra = this.extraTracks) {
    this.extraTracks = (extra || []).filter((t) => t && t.fileId && !this.deletedIds.has(t.fileId));
    this.rawIndex = index;
    const all = [];
    const seen = new Set();
    for (let t of [...((index && index.tracks) || []), ...this.extraTracks]) {
      if (!t || !t.fileId || seen.has(t.fileId) || this.deletedIds.has(t.fileId)) continue;
      seen.add(t.fileId);
      const o = this.overrides.get(t.fileId); if (o) t = { ...t, ...o }; // edits not yet saved to Drive
      const durationSec = Number(t.durationSec) || 0;
      all.push({ ...t, title: String(t.title || 'Untitled'), durationSec, durationText: t.durationText || (durationSec ? formatDuration(durationSec) : ''), instrumental: t.instrumental === true || t.instrumental === 'Yes', model: resolveModel(t), archive: t.archive || '' });
    }
    this.tracks = all;
    this.byId = new Map(all.map((t) => [t.fileId, t]));
    this.search = new Map(all.map((t) => [t.fileId, buildSearchString(t)]));
    this.hasInstrumental = all.some((t) => t.instrumental);
    this.models = [...new Set(all.map((t) => t.model).filter(Boolean))].sort();
    this.archives = [...new Set(all.map((t) => t.archive).filter(Boolean))].sort().reverse();
    this.emit('library');
  },

  stats(id) { return getTrackStats(this.state.tracks[id]); },

  mutate(fn, { sync = true } = {}) {
    const r = fn(this.state);
    this.emit('state');
    this.persistSoon();
    if (sync) this.emit('dirty');
    return r;
  },
  replaceState(s) { this.state = s; this.emit('state'); this.persistSoon(); },
  persistSoon() { clearTimeout(this._pt); this._pt = setTimeout(() => this.flush(), 250); },
  flush() { clearTimeout(this._pt); return idb.metaSet('state', this.state).catch((e) => console.warn('save state', e)); },
};
