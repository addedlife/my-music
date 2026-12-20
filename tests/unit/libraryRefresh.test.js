import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/storage/idb.js', () => {
  const m = new Map();
  return { metaGet: async (k) => m.get(k), metaSet: async (k, v) => { m.set(k, v); } };
});

import { SyncManager } from '../../src/sync/syncManager.js';
import { store } from '../../src/state/store.js';

describe('Library pull-to-refresh reloads library-extra.json', () => {
  beforeEach(() => {
    store.deleted = []; store.deletedIds = new Set(); store.overrides = new Map();
    store.setIndex({ tracks: [{ fileId: 'idx1', title: 'Index one' }] }, []);
  });

  it('force-reads extra metadata and picks up a newly exported song even if the stamp looked unchanged', async () => {
    const ad = {
      data: { tracks: [{ fileId: 'old', title: 'Old extra', created: '2026-01-01 10:00' }], deleted: [] },
      modifiedTime: 't1',
      metaCalls: [],
      readCalls: [],
      async getIndexMeta() { return { id: 'idx', md5Checksum: 'i1', modifiedTime: 'i1' }; },
      async downloadJson() { return { tracks: [{ fileId: 'idx1', title: 'Index one' }] }; },
      async getExtraMeta(opts) { this.metaCalls.push(opts || null); return { id: 'extra', modifiedTime: this.modifiedTime, md5Checksum: 'm-' + this.modifiedTime }; },
      async readExtra(id, opts) { this.readCalls.push({ id, opts: opts || null }); return JSON.parse(JSON.stringify(this.data)); },
      driveListed: 0,
      async listMp3Files() { this.driveListed++; return [{ id: 'new1', name: 'new1.mp3', size: 10, createdTime: '2026-12-20T17:00:00.000Z', modifiedTime: '2026-12-20T17:00:00.000Z', md5Checksum: 'n1' }]; },
      async ensureAuth() { return true; },
    };
    const sync = new SyncManager({ adapter: ad, store });
    store.indexMeta = { id: 'idx', md5Checksum: 'i1', modifiedTime: 'i1' };
    await sync.pullExtra();
    expect(store.byId.has('old')).toBe(true);

    ad.data = { tracks: [
      { fileId: 'old', title: 'Old extra', created: '2026-01-01 10:00' },
      { fileId: 'new1', title: 'Just exported', addedAt: new Date().toISOString(), created: '2026-12-20 17:00' },
    ], deleted: [] };
    ad.modifiedTime = 't1'; // stamp unchanged on purpose: force refresh must still re-read
    sync.lastExtraStamp = sync.extraStamp({ id: 'extra', modifiedTime: 't1', md5Checksum: 'm-t1' });
    expect(await sync.refreshExtraIfChanged()).toBe(false);
    expect(store.byId.has('new1')).toBe(false);

    await sync.refreshLibrary();
    expect(ad.metaCalls.some((c) => c && c.fresh)).toBe(true);
    expect(ad.readCalls.some((c) => c.opts && c.opts.cacheBust)).toBe(true);
    expect(store.byId.has('new1')).toBe(true);
    expect(ad.driveListed).toBeGreaterThan(0);
    expect(store.driveInfo.get('new1').createdTime).toBe('2026-12-20T17:00:00.000Z');
  });
});
