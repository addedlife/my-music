import * as idb from '../storage/idb.js';

export class DownloadManager extends EventTarget {
  constructor({ adapter, store, concurrency = 3 }) {
    super();
    this.adapter = adapter; this.store = store;
    this.concurrency = Math.max(2, Math.min(3, concurrency));
    this.queue = []; this.active = new Map();
    this.total = 0; this.done = 0; this.failed = 0; this.lastError = '';
  }
  get running() { return this.queue.length > 0 || this.active.size > 0; }
  progress() { return { total: this.total, done: this.done, failed: this.failed, active: this.active.size, queued: this.queue.length, running: this.running, error: this.lastError }; }
  emit() { this.dispatchEvent(new Event('progress')); }

  enqueue(ids) {
    if (!this.running) { this.total = 0; this.done = 0; this.failed = 0; this.lastError = ''; }
    let n = 0;
    for (const id of ids) {
      if (this.store.offline.has(id) || this.active.has(id) || this.queue.includes(id)) continue;
      this.queue.push(id); this.store.downloading.add(id); n++;
    }
    this.total += n;
    this.emit(); this.store.emit('offline');
    this.pump();
    return n;
  }
  pump() {
    while (this.active.size < this.concurrency && this.queue.length) {
      const id = this.queue.shift();
      const ctl = new AbortController();
      this.active.set(id, ctl);
      this.runOne(id, ctl).finally(() => {
        this.active.delete(id); this.store.downloading.delete(id);
        this.emit(); this.store.emit('offline');
        this.pump();
      });
    }
  }
  async runOne(id, ctl) {
    try {
      let blob = await idb.getCached(id);
      if (!blob) blob = await this.adapter.fetchAudio(id, ctl.signal);
      if (ctl.signal.aborted) return;
      await idb.putPinned(id, blob);
      this.store.offline.add(id);
      this.done++;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      this.failed++;
      this.lastError = e && e.name === 'QuotaError' ? 'Storage is full — some songs were not saved.' : e && e.name === 'AuthRequiredError' ? 'Reconnect Google Drive to download.' : (e && e.message) || 'Download failed';
      if (e && (e.name === 'QuotaError' || e.name === 'AuthRequiredError')) this.cancel(false);
    }
  }
  cancel(resetError = true) {
    for (const id of this.queue) this.store.downloading.delete(id);
    this.total -= this.queue.length;
    this.queue = [];
    for (const ctl of this.active.values()) ctl.abort();
    if (resetError) this.lastError = '';
    this.emit(); this.store.emit('offline');
  }
  async remove(id) { await idb.deletePinned(id); this.store.offline.delete(id); this.store.emit('offline'); }
  async clearAll() { this.cancel(); await idb.clearPinned(); this.store.offline.clear(); this.store.emit('offline'); }
}
