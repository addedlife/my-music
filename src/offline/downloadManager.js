import * as idb from '../storage/idb.js';
import { preparePlayableBlob } from '../audio/audioBlob.js';

const MIN_CONCURRENCY = 2;
const MAX_CONCURRENCY = 6;
const PROGRESS_EMIT_MS = 80;

export class DownloadManager extends EventTarget {
  constructor({ adapter, store, concurrency = 6, onBlob }) {
    super();
    this.adapter = adapter; this.store = store; this.onBlob = onBlob;
    this.force = new Set(); this.failedAt = new Map();
    this.concurrency = Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, Number(concurrency) || 6));
    this.queue = []; this.active = new Map();
    this.fileProgress = new Map(); // fileId -> { received, total }
    this.bytesDone = 0; this.bytesTotal = 0;
    this.total = 0; this.done = 0; this.failed = 0; this.lastError = '';
    this._lastEmit = 0;
  }
  get running() { return this.queue.length > 0 || this.active.size > 0; }
  progress() {
    let activeBytes = 0; let activeTotal = 0; let activeFrac = 0;
    for (const [id, p] of this.fileProgress) {
      if (!this.active.has(id) || !p) continue;
      activeBytes += p.received || 0;
      activeTotal += p.total || 0;
      if (p.total) activeFrac += Math.min(0.99, (p.received || 0) / p.total);
      else if (p.received) activeFrac += 0.15;
    }
    const finished = this.done + this.failed;
    const units = finished + activeFrac;
    return {
      total: this.total, done: this.done, failed: this.failed, active: this.active.size, queued: this.queue.length,
      running: this.running, error: this.lastError, concurrency: this.concurrency,
      bytesReceived: this.bytesDone + activeBytes, bytesTotal: this.bytesTotal + activeTotal,
      fraction: this.total ? Math.min(1, units / this.total) : 0,
    };
  }
  emit(force = false) {
    const now = Date.now();
    if (!force && now - this._lastEmit < PROGRESS_EMIT_MS) return;
    this._lastEmit = now;
    this.dispatchEvent(new Event('progress'));
  }
  emitNow() { this.emit(true); }

  // force: re-download copies that are already offline (replaced files)
  enqueue(ids, { force = false } = {}) {
    if (!this.running) { this.total = 0; this.done = 0; this.failed = 0; this.lastError = ''; this.bytesDone = 0; this.bytesTotal = 0; this.fileProgress.clear(); }
    let n = 0;
    for (const id of ids) {
      if ((!force && this.store.offline.has(id)) || this.active.has(id) || this.queue.includes(id)) continue;
      if (force) this.force.add(id);
      this.queue.push(id); this.store.downloading.add(id); n++;
      const t = this.store.byId.get(id); const d = this.store.driveInfo.get(id);
      this.bytesTotal += (d && d.size) || (t && t.size) || 0;
    }
    this.total += n;
    this.emitNow(); this.store.emit('offline');
    this.pump();
    return n;
  }
  pump() {
    while (this.active.size < this.concurrency && this.queue.length) {
      const id = this.queue.shift();
      const ctl = new AbortController();
      this.active.set(id, ctl);
      this.runOne(id, ctl).finally(() => {
        this.active.delete(id); this.store.downloading.delete(id); this.fileProgress.delete(id);
        this.emitNow(); this.store.emit('offline');
        this.pump();
      });
    }
  }
  noteBytes(id, p) {
    const prev = this.fileProgress.get(id);
    this.fileProgress.set(id, { received: (p && p.received) || 0, total: (p && p.total) || 0 });
    this.emit(!prev);
  }
  async runOne(id, ctl) {
    try {
      const forced = this.force.delete(id);
      let blob = forced ? null : await idb.getCached(id);
      const t = this.store.byId.get(id); const d = this.store.driveInfo.get(id);
      // A cached copy from before the file was replaced must not be re-pinned as if it were current
      if (blob && !forced && this.adapter.kind !== 'mock' && t && ((d && d.size) || t.size) && blob.size !== ((d && d.size) || t.size)) blob = null;
      const blobOpts = { filename: t && t.filename, allowSmall: this.adapter.kind === 'mock' };
      if (blob) {
        try { blob = await preparePlayableBlob(blob, blobOpts); } catch { blob = null; }
      }
      if (!blob) {
        const raw = await this.adapter.fetchAudio(id, ctl.signal, {
          filename: t && t.filename,
          allowSmall: blobOpts.allowSmall,
          onProgress: (p) => this.noteBytes(id, p),
        });
        // Drive fetchAudio already returns a verified audio/* blob. Skip a second full-file copy.
        blob = raw && raw.type && String(raw.type).startsWith('audio/') ? raw : await preparePlayableBlob(raw, blobOpts);
      }
      if (ctl.signal.aborted) return;
      await idb.putPinned(id, blob, { srcSize: (d && d.size) || (t && t.size) || 0, srcMod: (d && d.modifiedTime) || '', srcMd5: (d && d.md5) || '' });
      this.store.offline.add(id); this.store.stale.delete(id); this.failedAt.delete(id);
      this.bytesDone += blob.size || 0;
      this.done++;
      this.emitNow();
      // Cover extraction is useful but must not hold the download slot.
      if (this.onBlob && t) {
        const track = t; const saved = blob;
        setTimeout(() => { try { this.onBlob(track, saved); } catch {} }, 0);
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      this.failedAt.set(id, Date.now());
      this.failed++;
      this.lastError = e && e.name === 'QuotaError' ? 'Storage is full — some songs were not saved.' : e && e.name === 'AuthRequiredError' ? 'Reconnect Google Drive to download.' : (e && e.message) || 'Download failed';
      if (e && (e.name === 'QuotaError' || e.name === 'AuthRequiredError')) this.cancel(false);
      // Drive asked us to slow down: drop one slot so the remaining queue stays under the rate limit.
      if (e && (e.status === 429 || /rateLimitExceeded|userRateLimitExceeded/.test(String(e.message || '')))) {
        this.concurrency = Math.max(MIN_CONCURRENCY, this.concurrency - 1);
      }
    }
  }
  // Quietly re-download copies that no longer match Drive (skips ones that failed in the last 10 minutes)
  refreshStale(ids) { return this.enqueue(ids.filter((id) => Date.now() - (this.failedAt.get(id) || 0) > 600000), { force: true }); }
  cancel(resetError = true) {
    this.force.clear();
    for (const id of this.queue) this.store.downloading.delete(id);
    this.total -= this.queue.length;
    this.queue = [];
    for (const ctl of this.active.values()) ctl.abort();
    this.fileProgress.clear();
    if (resetError) this.lastError = '';
    this.emitNow(); this.store.emit('offline');
  }
  async remove(id) { await idb.deletePinned(id); this.store.offline.delete(id); this.store.emit('offline'); }
  // Deleted song: cancel any download of it and drop every copy on this device (offline + auto-cache).
  async forget(id) {
    this.queue = this.queue.filter((x) => x !== id);
    const ctl = this.active.get(id); if (ctl) ctl.abort();
    this.force.delete(id); this.store.downloading.delete(id); this.fileProgress.delete(id);
    await Promise.all([idb.deletePinned(id), idb.deleteLru([id])]).catch(() => {});
    this.store.offline.delete(id); this.store.stale.delete(id); this.store.lruIds.delete(id);
    this.emitNow(); this.store.emit('offline');
  }
  async clearAll() { this.cancel(); await idb.clearPinned(); this.store.offline.clear(); this.store.emit('offline'); }
}
