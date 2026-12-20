import * as idb from '../storage/idb.js';
import { mergePlayerState, sanitizeState, reconcileHistoryListen } from '../state/crdt.js';
import { trackFromDriveFile, mergeExtraTracks, filterDeletedTracks, extraTracksDiffer } from '../drive/adapter.js';

export class SyncManager extends EventTarget {
  constructor({ adapter, store }) {
    super();
    this.adapter = adapter; this.store = store;
    this.status = { state: 'idle', lastSyncAt: 0, message: '' };
    this.lastPulledModifiedTime = '';
    this.busy = null; this.pushTimer = null;
    this.lastExtraStamp = null; // md5/modifiedTime of library-extra.json as last pulled
  }
  async init() {
    this.lastPulledModifiedTime = (await idb.metaGet('lastPulledModifiedTime')) || '';
    this.status.lastSyncAt = (await idb.metaGet('lastSyncAt')) || 0;
    const deleted = await idb.metaGet('deletedIds').catch(() => null);
    if (deleted && deleted.length) {
      const before = this.store.deleted.length;
      this.store.setDeleted(deleted);
      if (this.store.deleted.length !== before && this.store.rawIndex) this.store.setIndex(this.store.rawIndex);
    }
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
    const extra = this.store.extraTracks.filter((t) => !ids.has(t.fileId) && !this.store.deletedIds.has(t.fileId));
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

  // Only songs that really are in library-index.json. (Using store.tracks minus addedFromDrive made
  // library-extra.json songs without that flag count as index songs, so they vanished on every other sync.)
  indexIds() { return new Set(((this.store.rawIndex && this.store.rawIndex.tracks) || []).map((t) => t && t.fileId).filter(Boolean)); }

  extraStamp(meta) { return meta ? (meta.id || '') + '|' + (meta.md5Checksum || '') + '|' + (meta.modifiedTime || '') : ''; }

  // Pull songs other devices found with Sync New Files (library-extra.json) into this device,
  // along with deletion tombstones: a song deleted on any device leaves this library too.
  async pullExtra({ force = false } = {}) {
    if (!this.adapter.getExtraMeta) return null;
    const meta = await this.adapter.getExtraMeta(force ? { fresh: true } : undefined);
    if (!meta) return null;
    const data = await this.adapter.readExtra(meta.id, force ? { cacheBust: true } : undefined);
    const remote = data && Array.isArray(data.tracks) ? data.tracks : [];
    const remoteDeleted = data && Array.isArray(data.deleted) ? data.deleted : []; // older files have no deleted list
    const deletedBefore = this.store.deleted.length;
    if (remoteDeleted.length) this.store.setDeleted(remoteDeleted);
    const merged = mergeExtraTracks(this.store.extraTracks, remote, this.indexIds(), this.store.deletedIds, { prefer: 'remote' });
    const changed = extraTracksDiffer(merged, this.store.extraTracks)
      || this.store.deleted.length !== deletedBefore
      || this.store.tracks.some((t) => this.store.deletedIds.has(t.fileId));
    if (changed) {
      await Promise.all([idb.metaSet('extraTracks', merged), idb.metaSet('deletedIds', this.store.deleted)]);
      const index = (await idb.metaGet('index')) || this.store.rawIndex || { tracks: [] };
      this.store.setIndex(index, merged);
    }
    this.lastExtraStamp = this.extraStamp(meta);
    return meta;
  }
  // Light check for the live refresh: reads only library-extra.json's md5/modifiedTime, and downloads
  // the file only when it changed since the last pull.
  async refreshExtraIfChanged() {
    if (!this.adapter.getExtraMeta) return false;
    const meta = await this.adapter.getExtraMeta();
    if (!meta) return false;
    if (this.lastExtraStamp && this.extraStamp(meta) === this.lastExtraStamp) return false;
    const before = this.store.extraTracks;
    await this.pullExtra();
    const changed = this.store.extraTracks !== before;
    if (changed) await this.refreshDriveInfo().catch((e) => { if (e && e.name === 'AuthRequiredError') throw e; });
    return changed;
  }
  // Pull-to-refresh: ignore cached extra-file id and HTTP caches so a just-written
  // library-extra.json (live Suno export) shows up without a full page reload.
  async refreshLibrary() {
    this.lastExtraStamp = null;
    if (this.adapter.ensureAuth) await this.adapter.ensureAuth();
    await this.refreshIndex().catch((e) => { if (e && e.name === 'AuthRequiredError') throw e; });
    await this.pullExtra({ force: true });
    await this.refreshDriveInfo().catch((e) => { if (e && e.name === 'AuthRequiredError') throw e; });
    return true;
  }
  async pushExtra() {
    if (!this.adapter.writeExtra) return;
    if (!this.adapter.getExtraMeta) return;
    // Read the remote file fresh and merge it in, richer entry wins and this device wins ties,
    // so a blank stub found by Sync New Files here never overwrites a fully described entry in Drive,
    // and an edit made on this device is not replaced by the older remote copy.
    const meta = await this.adapter.getExtraMeta();
    let remote = [], remoteDeleted = [];
    if (meta) {
      const data = await this.adapter.readExtra(meta.id);
      remote = data && Array.isArray(data.tracks) ? data.tracks : [];
      remoteDeleted = data && Array.isArray(data.deleted) ? data.deleted : [];
    }
    if (remoteDeleted.length) this.store.setDeleted(remoteDeleted);
    const merged = mergeExtraTracks(this.store.extraTracks, remote, this.indexIds(), this.store.deletedIds, { prefer: 'local' });
    if (extraTracksDiffer(merged, this.store.extraTracks) || this.store.deleted.length) {
      await Promise.all([idb.metaSet('extraTracks', merged), idb.metaSet('deletedIds', this.store.deleted)]);
      const index = (await idb.metaGet('index')) || this.store.rawIndex || { tracks: [] };
      this.store.setIndex(index, merged);
    }
    await this.adapter.writeExtra({ version: 1, updatedAt: new Date().toISOString(), tracks: filterDeletedTracks(merged, this.store.deletedIds), deleted: this.store.deleted }, meta ? meta.id : null);
    this.lastExtraStamp = null; // our own write changed the file: re-stamp on the next check
  }

  // Delete a song for real: trash the Drive file, then make the deletion stick everywhere.
  // The tombstone goes to library-extra.json, the song comes out of library-index.json in Drive,
  // and this device filters it out of every future index. Throws only when the trash itself fails
  // (nothing has changed then); later steps report warnings instead of undoing a done deletion.
  async deleteTrack(fileId) {
    if (!this.adapter.trashFile) throw new Error('Deleting songs is not available here');
    await this.adapter.trashFile(fileId);
    const warnings = [];
    this.store.setDeleted([{ fileId, at: Date.now() }]);
    this.store.driveInfo.delete(fileId);
    const extra = filterDeletedTracks(this.store.extraTracks, this.store.deletedIds);
    const raw = this.store.rawIndex || (await idb.metaGet('index').catch(() => null)) || { tracks: [] };
    const localIndex = { ...raw, tracks: filterDeletedTracks(raw.tracks, this.store.deletedIds) };
    await Promise.all([idb.metaSet('deletedIds', this.store.deleted), idb.metaSet('extraTracks', extra), idb.metaSet('index', localIndex)]).catch(() => {});
    this.store.setIndex(localIndex, extra);
    // Rewrite library-index.json in Drive without the song (and any other tombstoned songs),
    // re-read right before writing so other changes are not lost.
    if (this.adapter.writeIndex && this.adapter.getIndexMeta) {
      try {
        const meta = await this.adapter.getIndexMeta();
        if (meta) {
          const index = await this.adapter.downloadJson(meta.id);
          if (index && Array.isArray(index.tracks) && index.tracks.some((t) => this.store.deletedIds.has(t.fileId))) {
            index.tracks = filterDeletedTracks(index.tracks, this.store.deletedIds);
            const w = await this.adapter.writeIndex(meta.id, index);
            this.store.indexMeta = { id: meta.id, md5Checksum: (w && w.md5Checksum) || '', modifiedTime: (w && w.modifiedTime) || '' };
            await Promise.all([idb.metaSet('index', index), idb.metaSet('indexMeta', this.store.indexMeta)]);
            this.store.setIndex(index, this.store.extraTracks);
          }
        }
      } catch (e) { warnings.push('index'); }
    }
    try { await this.pushExtra(); } catch (e) { warnings.push('extra'); }
    return { warnings };
  }

  // One listing of the MP3s folder gives size, hashes, and Drive createdTime (upload time) of every file.
  async refreshDriveInfo() {
    if (!this.adapter.listMp3Files) return;
    try {
      const files = await this.adapter.listMp3Files();
      this.store.driveInfo = new Map(files.map((f) => [f.id, { size: Number(f.size) || 0, modifiedTime: f.modifiedTime || '', md5: f.md5Checksum || '', createdTime: f.createdTime || '' }]));
      this.store.emit('driveinfo');
    } catch (e) { if (e && e.name === 'AuthRequiredError') throw e; }
  }

  fullSync() { return this.run('Syncing…', async () => { await this.refreshIndex(); await this.refreshDriveInfo(); await this.pullExtra(); await this.pull(); await this.push(); }); }
  syncNow() { return this.fullSync(); }

  syncNewFiles() {
    return this.run('Looking for new files…', async () => {
      await this.pullExtra().catch(() => {}); // pick up deletions from other devices first
      const files = await this.adapter.listMp3Files();
      this.store.driveInfo = new Map(files.map((f) => [f.id, { size: Number(f.size) || 0, modifiedTime: f.modifiedTime || '', md5: f.md5Checksum || '', createdTime: f.createdTime || '' }]));
      this.store.emit('driveinfo');
      const known = new Set([...this.store.tracks.map((t) => t.fileId), ...this.store.deletedIds]);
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
