import * as idb from '../storage/idb.js';
import { writeTag, readTags, parseTag, editsForChanges, NotMp3Error } from './id3tag.js';

// Song edits: Drive's MP3 files are the source of truth. Every save rewrites the tag inside the
// file in Drive (same file ID and name), then updates that song in library-index.json.
// Edits show instantly on this device, wait in a queue while offline / signed out, and sync later.
export const EDIT_FIELDS = ['title', 'artist', 'album', 'style', 'lyrics', 'instrumental'];

export class EditManager extends EventTarget {
  constructor({ adapter, store, onExtraChanged }) {
    super();
    this.adapter = adapter; this.store = store; this.onExtraChanged = onExtraChanged;
    this.queue = []; this.status = { state: 'idle', message: '' }; this.running = null;
  }
  async init() {
    this.queue = (await idb.metaGet('pendingEdits')) || [];
    this.applyOverrides(false);
  }
  setStatus(state, message = '') { this.status = { state, message }; this.dispatchEvent(new Event('status')); }
  pending() { return this.queue.length; }
  // A deleted song's waiting edits go with it, so they can never write to the trashed file.
  async drop(fileId) {
    const before = this.queue.length;
    this.queue = this.queue.filter((e) => e.fileId !== fileId);
    if (this.queue.length !== before) { await this.persist(); this.applyOverrides(); }
  }
  isPending(fileId) { return this.queue.some((e) => e.fileId === fileId); }
  applyOverrides(refresh = true) {
    const m = new Map();
    for (const e of this.queue) m.set(e.fileId, { ...(m.get(e.fileId) || {}), ...e.changes });
    this.store.overrides = m;
    if (refresh) this.store.setIndex(this.store.rawIndex || { tracks: [] });
  }
  persist() { return idb.metaSet('pendingEdits', this.queue); }

  // Reads the song's current tag (from this device's copy if it has one, else the first bytes from Drive).
  async readCurrentTags(fileId) {
    try {
      const blob = await idb.getCached(fileId);
      let head;
      if (blob) head = new Uint8Array(await blob.slice(0, 262144).arrayBuffer());
      else if (this.adapter.fetchRange && this.adapter.hasValidToken()) head = await this.adapter.fetchRange(fileId, 0, 131071);
      else return null;
      const h = parseTagHeaderSize(head);
      if (h > head.length) {
        if (blob) head = new Uint8Array(await blob.slice(0, h).arrayBuffer());
        else head = await this.adapter.fetchRange(fileId, 0, h - 1);
      }
      return readTags(head);
    } catch { return null; }
  }

  // changes: only the fields that changed. Applies locally now, then saves to Drive.
  async save(fileId, changes, { process = true } = {}) {
    const clean = {};
    for (const k of EDIT_FIELDS) if (k in changes) clean[k] = k === 'instrumental' ? !!changes[k] : String(changes[k] ?? '');
    if (!Object.keys(clean).length) return;
    const last = this.queue.filter((e) => e.fileId === fileId).pop();
    if (last && !last.started) Object.assign(last.changes, clean);
    else this.queue.push({ fileId, changes: clean, at: Date.now() });
    await this.persist();
    this.applyOverrides();
    this.store.emit('state');
    return process ? this.process() : this.status.state;
  }

  // Runs the queue one edit at a time. Returns the final status state.
  process() {
    if (this.running) return this.running.then(() => (this.queue.length ? this.process() : this.status.state));
    this.running = (async () => {
      try {
        while (this.queue.length) {
          if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.setStatus('offline', 'Saved on this device. Drive updates when you’re back online.'); return 'offline'; }
          if (!this.adapter.hasValidToken()) { this.setStatus('signed-out', 'Saved on this device. Sign in to update Drive.'); return 'signed-out'; }
          if (this.adapter.hasEditAccess && !this.adapter.hasEditAccess()) { this.setStatus('needs-access', 'Saved on this device. Allow editing to update the files in Drive.'); return 'needs-access'; }
          const e = this.queue[0];
          this.setStatus('saving', 'Saving to Drive…');
          try { await this.applyOne(e); }
          catch (err) {
            if (err && err.name === 'EditAccessError') { this.setStatus('needs-access', err.message); return 'needs-access'; }
            if (err && err.name === 'AuthRequiredError') { this.setStatus('signed-out', 'Saved on this device. Sign in to update Drive.'); return 'signed-out'; }
            if ((err && err.name === 'NotMp3Error') || (err && err.status === 404)) {
              this.queue.shift(); await this.persist();
          (this.savedIds = this.savedIds || []).push(e.fileId); this.applyOverrides();
              this.setStatus('error', err.status === 404 ? 'That song’s file is no longer in Drive' : 'Only MP3 files can be edited'); return 'error';
            }
            e.tries = (e.tries || 0) + 1; e.started = false; await this.persist();
            this.setStatus('error', (err && err.message) || 'Could not save to Drive'); return 'error';
          }
          this.queue.shift(); await this.persist();
          this.applyOverrides();
        }
        this.setStatus('ok', 'Saved to Drive');
        return 'ok';
      } catch (err) { this.setStatus('error', (err && err.message) || 'Could not save to Drive'); return 'error'; }
    })();
    // Clear it once settled. (A run that finishes without awaiting anything is already settled here, so doing this inside the run would leave a finished promise stuck in place.)
    const p = this.running;
    p.finally(() => { if (this.running === p) this.running = null; });
    return p;
  }

  async applyOne(e) {
    e.started = true; await this.persist();
    const changes = { ...e.changes };
    // later queued edits of the same song ride along
    const src = await this.adapter.fetchAudioForEdit(e.fileId);
    const out = writeTag(src, editsForChanges(changes, readTags(src)));
    const r = await this.adapter.updateAudio(e.fileId, out);
    // this device's copies now match Drive
    const blob = new Blob([out], { type: 'audio/mpeg' });
    const pinned = (await idb.pinnedIds()).includes(e.fileId);
    const md5 = (r && r.md5Checksum) || '', mod = (r && r.modifiedTime) || '';
    if (this.store.driveInfo) {
      const prev = this.store.driveInfo.get(e.fileId) || {};
      this.store.driveInfo.set(e.fileId, { size: Number(r && r.size) || out.length, modifiedTime: mod, md5, createdTime: prev.createdTime || '' });
    }
    if (pinned) await idb.putPinned(e.fileId, blob, { srcSize: Number(r && r.size) || out.length, srcMod: mod, srcMd5: md5 }).catch(() => {});
    else if (await idb.hasCached(e.fileId)) await idb.putLru(e.fileId, blob).catch(() => {});
    await this.updateIndex(e.fileId, changes, Number(r && r.size) || out.length);
  }

  // Read-modify-write of library-index.json, re-read right before writing so other changes aren't lost.
  async updateIndex(fileId, changes, size) {
    const patch = (t) => {
      for (const [k, v] of Object.entries(changes)) t[k] = k === 'instrumental' ? (typeof t.instrumental === 'string' ? (v ? 'Yes' : 'No') : !!v) : v;
      t.size = size; t.editedAt = new Date().toISOString();
    };
    const meta = await this.adapter.getIndexMeta();
    if (meta) {
      const index = await this.adapter.downloadJson(meta.id);
      const t = index && Array.isArray(index.tracks) ? index.tracks.find((x) => x.fileId === fileId) : null;
      if (t) {
        patch(t);
        const w = await this.adapter.writeIndex(meta.id, index);
        this.store.indexMeta = { id: meta.id, md5Checksum: (w && w.md5Checksum) || '', modifiedTime: (w && w.modifiedTime) || '' };
        await Promise.all([idb.metaSet('index', index), idb.metaSet('indexMeta', this.store.indexMeta)]);
        this.store.rawIndex = index;
        return;
      }
    }
    // a song found by Sync New Files lives in library-extra.json instead
    const x = this.store.extraTracks.find((t) => t.fileId === fileId);
    if (x) { patch(x); await idb.metaSet('extraTracks', this.store.extraTracks); if (this.onExtraChanged) await this.onExtraChanged(); }
  }
}

function parseTagHeaderSize(b) {
  if (!b || b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
  return 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f));
}
export { NotMp3Error };
