import * as idb from '../storage/idb.js';
import { mergePlayerState, sanitizeState, reconcileHistoryListen } from '../state/crdt.js';
import { trackFromDriveFile, mergeExtraTracks } from '../drive/adapter.js';

export class SyncManager extends EventTarget {
  constructor({ adapter, store }) {
    super();
    this.adapter = adapter; this.store = store;
    this.status = { state: 'idle', lastSyncAt: 0, message: '' };
    this.lastPulledModifiedTime = '';
    this.busy = null; this.pushTimer = null;
  }
  async init() {
    this.lastPulledModifiedTime = (await idb.metaGet('lastPulledModifiedTime')) || '';
    this.status.lastSyncAt = (await idb.metaGet('lastSyncAt')) || 0;
  }
  setStatus(state, message = '') { this.status = { ...this.status, state, message }; this.dispatchEvent(new Event('status')); }

  async refreshIndex() {
    const meta = await this.adapter.getIndexMeta();
    if (!meta) throw new Error('library-index.json was not found in your Drive folder');
    const cached = this.store.indexMeta;
    if (cached && cached.id === meta.id && cached.md5Checksum === meta.md5Checksum && cached.modifiedTime === meta.modifiedTime && this.store.tracks.length) return false;
    const index = await this.adapter.downloadJson(meta.id);
    if (!index || !Array.isArray(index.tracks)) throw new Error('library-index.json is not valid');
    this.store.indexMeta = { id: meta.id, md5Checksum: meta.md5Checksum || '', modifiedTime: meta.modifiedTime || '' };
    // Drop locally-added tracks that the index now contains.
    const ids = new Set(index.tracks.map((t) => t.fileId));
    const extra = this.store.extraTracks.filter((t) => !ids.has(t.fileId));
    await Promise.all([idb.metaSet('index', index), idb.metaSet('indexMeta', this.store.indexMeta), idb.metaSet('extraTracks', extra)]);
    this.store.setIndex(index, extra);
    return true;
  }

  async pull() {
    const meta = await this.adapter.getStateMeta();
    if (!meta) return null;
    const remote = sanitizeState(await this.adapter.readState(meta.id));
    const merged = mergePlayerState(this.store.state, remote); reconcileHistoryListen(merged); this.store.replaceState(merged);
    this.lastPulledModifiedTime = meta.modifiedTime || '';
    await idb.metaSet('lastPulledModifiedTime', this.lastPulledModifiedTime);
    return meta;
  }

  async push() {
    let meta = await this.adapter.getStateMeta();
    if (meta && meta.modifiedTime && meta.modifiedTime !== this.lastPulledModifiedTime && meta.modifiedTime > (this.lastPulledModifiedTime || '')) {
      meta = (await this.pull()) || meta; // someone else wrote: pull -> merge -> push
    }
    await this.store.flush();
    const r = await this.adapter.writeState(this.store.state, meta ? meta.id : null);
    this.lastPulledModifiedTime = (r && r.modifiedTime) || this.lastPulledModifiedTime;
    await idb.metaSet('lastPulledModifiedTime', this.lastPulledModifiedTime);
  }

  run(label, fn) {
    if (this.busy) return this.busy.then(() => this.run(label, fn));
    this.setStatus('syncing', label);
    this.busy = (async () => {
      try {
        const r = await fn();
        this.status.lastSyncAt = Date.now();
        await idb.metaSet('lastSyncAt', this.status.lastSyncAt);
        this.setStatus('ok', '');
        return r;
      } catch (e) {
        if (e && e.name === 'AuthRequiredError') this.setStatus('auth', e.message);
        else if (typeof navigator !== 'undefined' && navigator.onLine === false) this.setStatus('offline', 'You are offline');
        else this.setStatus('error', (e && e.message) || 'Sync failed');
        throw e;
      } finally { this.busy = null; }
    })();
    return this.busy;
  }

  indexIds() { return new Set(this.store.tracks.filter((t) => !t.addedFromDrive).map((t) => t.fileId)); }

  // Pull songs other devices found with Sync New Files (library-extra.json) into this device.
  async pullExtra() {
    if (!this.adapter.getExtraMeta) return null;
    const meta = await this.adapter.getExtraMeta();
    if (!meta) return null;
    const data = await this.adapter.readExtra(meta.id);
    const remote = data && Array.isArray(data.tracks) ? data.tracks : [];
    const merged = mergeExtraTracks(this.store.extraTracks, remote, this.indexIds());
    if (merged.length !== this.store.extraTracks.length) {
      await idb.metaSet('extraTracks', merged);
      const index = (await idb.metaGet('index')) || { tracks: [] };
      this.store.setIndex(index, merged);
    }
    return meta;
  }
  async pushExtra() {
    if (!this.adapter.writeExtra) return;
    const meta = await this.pullExtra();
    await this.adapter.writeExtra({ version: 1, updatedAt: new Date().toISOString(), tracks: this.store.extraTracks }, meta ? meta.id : null);
  }

  // One listing of the MP3s folder gives the current size + modifiedTime of every file: how we notice files replaced in place.
  async refreshDriveInfo() {
    if (!this.adapter.listMp3Files) return;
    try {
      const files = await this.adapter.listMp3Files();
      this.store.driveInfo = new Map(files.map((f) => [f.id, { size: Number(f.size) || 0, modifiedTime: f.modifiedTime || '', md5: f.md5Checksum || '' }]));
      this.store.emit('driveinfo');
    } catch (e) { if (e && e.name === 'AuthRequiredError') throw e; }
  }

  fullSync() { return this.run('Syncing…', async () => { await this.refreshIndex(); await this.refreshDriveInfo(); await this.pullExtra(); await this.pull(); await this.push(); }); }
  syncNow() { return this.fullSync(); }

  syncNewFiles() {
    return this.run('Looking for new files…', async () => {
      const files = await this.adapter.listMp3Files();
      const known = new Set(this.store.tracks.map((t) => t.fileId));
      const added = files.filter((f) => !known.has(f.id)).map(trackFromDriveFile);
      if (added.length) {
        const extra = [...this.store.extraTracks, ...added];
        await idb.metaSet('extraTracks', extra);
        const index = (await idb.metaGet('index')) || { tracks: [] };
        this.store.setIndex(index, extra);
        await this.pushExtra(); // share with your other devices
      }
      return added.length;
    });
  }

  schedulePush(delay = 4000) {
    clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      if (!this.adapter.hasValidToken()) { this.setStatus('auth', 'Changes saved on this device. Reconnect to sync.'); return; }
      this.run('Saving…', () => this.push()).catch(() => {});
    }, delay);
  }
}
