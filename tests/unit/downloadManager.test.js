import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/storage/idb.js', () => ({
  getCached: async () => null,
  putPinned: async () => {},
  deletePinned: async () => {},
  deleteLru: async () => {},
  clearPinned: async () => {},
}));

import { DownloadManager } from '../../src/offline/downloadManager.js';

function wavBlob(n = 2048) {
  const buf = new Uint8Array(n);
  buf.set([0x52, 0x49, 0x46, 0x46]);
  return new Blob([buf], { type: 'audio/wav' });
}

function makeStore(ids) {
  const tracks = ids.map((id) => ({ fileId: id, filename: id + '.mp3', size: 3000 }));
  return {
    byId: new Map(tracks.map((t) => [t.fileId, t])),
    driveInfo: new Map(ids.map((id) => [id, { size: 3000, createdTime: '2026-12-20T17:00:00Z' }])),
    offline: new Set(),
    downloading: new Set(),
    stale: new Set(),
    lruIds: new Set(),
    emit() {},
  };
}

describe('DownloadManager concurrency and progress', () => {
  beforeEach(() => { vi.useRealTimers(); });

  it('runs up to six downloads at once', async () => {
    const ids = Array.from({ length: 10 }, (_, i) => 'f' + i);
    let current = 0; let peak = 0;
    const adapter = {
      kind: 'mock',
      async fetchAudio(id, signal, opts) {
        current++; peak = Math.max(peak, current);
        if (opts && opts.onProgress) opts.onProgress({ received: 1500, total: 3000 });
        await new Promise((r) => setTimeout(r, 40));
        current--;
        return wavBlob();
      },
    };
    const dm = new DownloadManager({ adapter, store: makeStore(ids), concurrency: 6 });
    dm.enqueue(ids);
    await vi.waitFor(() => expect(dm.running).toBe(false), { timeout: 4000 });
    expect(peak).toBe(6);
    expect(dm.done).toBe(10);
    expect(dm.progress().concurrency).toBe(6);
  });

  it('reports live byte progress before a file finishes', async () => {
    const ids = ['a'];
    let release;
    const gate = new Promise((r) => { release = r; });
    const adapter = {
      kind: 'mock',
      async fetchAudio(id, signal, opts) {
        if (opts && opts.onProgress) opts.onProgress({ received: 1200, total: 3000 });
        await gate;
        if (opts && opts.onProgress) opts.onProgress({ received: 3000, total: 3000 });
        return wavBlob(3000);
      },
    };
    const store = makeStore(ids);
    const dm = new DownloadManager({ adapter, store, concurrency: 6 });
    dm.enqueue(ids);
    let mid = null;
    await vi.waitFor(() => {
      const p = dm.progress();
      expect(p.running).toBe(true);
      expect(p.done).toBe(0);
      expect(p.bytesReceived).toBeGreaterThan(0);
      expect(p.fraction).toBeGreaterThan(0);
      expect(p.fraction).toBeLessThan(1);
      mid = p;
    });
    expect(mid.bytesReceived).toBe(1200);
    release();
    await vi.waitFor(() => expect(dm.running).toBe(false));
    expect(dm.done).toBe(1);
  });

  it('does not wait for cover extraction before starting the next download', async () => {
    const ids = ['a', 'b', 'c'];
    let artStarted = 0; let artFinished = 0;
    const adapter = {
      kind: 'mock',
      async fetchAudio() { return wavBlob(); },
    };
    const dm = new DownloadManager({
      adapter, store: makeStore(ids), concurrency: 2,
      onBlob: () => { artStarted++; return new Promise((r) => setTimeout(() => { artFinished++; r(); }, 200)); },
    });
    dm.enqueue(ids);
    await vi.waitFor(() => expect(dm.done).toBe(3), { timeout: 2000 });
    expect(artFinished).toBe(0);
    await vi.waitFor(() => expect(artStarted).toBe(3));
  });
});
