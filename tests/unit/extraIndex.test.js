import { describe, it, expect } from 'vitest';
import { mergeExtraTracks } from '../../src/drive/adapter.js';

describe('app-owned supplemental index (library-extra.json, edge case 2)', () => {
  it('unions local and remote extras by fileId', () => {
    const m = mergeExtraTracks([{ fileId: 'a' }, { fileId: 'b' }], [{ fileId: 'b' }, { fileId: 'c' }]);
    expect(m.map((t) => t.fileId)).toEqual(['a', 'b', 'c']);
  });
  it('drops songs the main library-index.json now contains', () => {
    const m = mergeExtraTracks([{ fileId: 'a' }], [{ fileId: 'c' }, null, {}], new Set(['a']));
    expect(m.map((t) => t.fileId)).toEqual(['c']);
  });
});

import { mergeDeleted, deletedIdSet, filterDeletedTracks } from '../../src/drive/adapter.js';
import { MockDriveAdapter } from '../../src/drive/mockDriveAdapter.js';
import { store } from '../../src/state/store.js';

describe('deletion tombstones (library-extra.json deleted list)', () => {
  it('merges tombstones newest-wins and drops malformed entries', () => {
    const m = mergeDeleted(
      [{ fileId: 'a', at: 100 }, { fileId: 'b', at: 50 }, null, {}],
      [{ fileId: 'a', at: 200 }, { fileId: 'c', at: 10 }],
    );
    expect(m).toEqual([{ fileId: 'c', at: 10 }, { fileId: 'b', at: 50 }, { fileId: 'a', at: 200 }]);
    expect(mergeDeleted([{ fileId: 'a', at: 300 }], [{ fileId: 'a', at: 200 }])).toEqual([{ fileId: 'a', at: 300 }]);
    expect(mergeDeleted(undefined, undefined)).toEqual([]); // older extra files have no deleted list
  });
  it('filters tombstoned songs out of extra tracks and index tracks', () => {
    const deleted = [{ fileId: 'a', at: 1 }];
    expect(mergeExtraTracks([{ fileId: 'a' }, { fileId: 'b' }], [{ fileId: 'a' }], new Set(), deletedIdSet(deleted)).map((t) => t.fileId)).toEqual(['b']);
    expect(filterDeletedTracks([{ fileId: 'a' }, { fileId: 'b' }], deleted).map((t) => t.fileId)).toEqual(['b']);
  });
  it('the store never shows a tombstoned song, from the index or the extra list', () => {
    store.deleted = []; store.deletedIds = new Set();
    store.setDeleted([{ fileId: 'gone', at: 1 }]);
    store.setIndex(
      { tracks: [{ fileId: 'gone', title: 'Gone' }, { fileId: 'kept', title: 'Kept' }] },
      [{ fileId: 'gone', title: 'Gone again' }, { fileId: 'extra', title: 'Extra' }],
    );
    expect(store.tracks.map((t) => t.fileId)).toEqual(['kept', 'extra']);
    expect(store.extraTracks.map((t) => t.fileId)).toEqual(['extra']);
    store.deleted = []; store.deletedIds = new Set(); store.setIndex({ tracks: [] }, []);
  });
});

describe('mock Drive trash (demo delete)', () => {
  it('trashes a song out of the demo listings and remembers it', async () => {
    const ad = new MockDriveAdapter({ latency: 0 });
    const before = (await ad.listMp3Files()).length;
    const r = await ad.trashFile('demo-001');
    expect(r).toMatchObject({ id: 'demo-001', trashed: true });
    expect(ad.trashed).toEqual(['demo-001']);
    expect(ad.index.tracks.some((t) => t.fileId === 'demo-001')).toBe(false);
    const files = await ad.listMp3Files();
    expect(files.length).toBe(before - 1);
    expect(files.some((f) => f.id === 'demo-001')).toBe(false);
    await ad.trashFile('demo-new-001'); // a Sync New Files song trashes too and stays out of listings
    expect((await ad.listMp3Files()).some((f) => f.id === 'demo-new-001')).toBe(false);
  });
  it('refuses to trash without edit access', async () => {
    const ad = new MockDriveAdapter({ latency: 0 });
    ad.editAccess = false;
    await expect(ad.trashFile('demo-001')).rejects.toMatchObject({ name: 'EditAccessError' });
    expect(ad.trashed).toEqual([]);
  });
});
