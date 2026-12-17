import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../src/storage/idb.js', () => {
  const m = new Map();
  return { metaGet: async (k) => m.get(k), metaSet: async (k, v) => { m.set(k, v); } };
});

import { SyncManager } from '../../src/sync/syncManager.js';
import { store } from '../../src/state/store.js';
import { mergeExtraTracks, extraRichness, extraTracksDiffer, trackFromDriveFile } from '../../src/drive/adapter.js';
import { trackSourceKind, shortModel } from '../../src/utils/normalize.js';
import { filterTracks, defaultFilters } from '../../src/library/query.js';

// Synthetic ids only: nothing here refers to a real Drive file.
const rich = (id, extra = {}) => ({ fileId: id, songId: 'song-' + id, title: 'Song ' + id + ' (Suno v6-mini)', model: 'Suno 6-mini (chirp-goose)', style: 'calm', lyrics: 'la la', durationSec: 200, durationText: '3:20', archive: '2026-11', ...extra });

function fakeAdapter(extra) {
  const ad = {
    data: extra, reads: 0, metaReads: 0, writes: [], modifiedTime: 't1',
    async getExtraMeta() { ad.metaReads++; return { id: 'extra', modifiedTime: ad.modifiedTime, md5Checksum: 'm' + ad.modifiedTime }; },
    async readExtra() { ad.reads++; return JSON.parse(JSON.stringify(ad.data)); },
    async writeExtra(obj) { ad.writes.push(JSON.parse(JSON.stringify(obj))); ad.data = JSON.parse(JSON.stringify(obj)); ad.modifiedTime = 'w' + ad.writes.length; return { id: 'extra' }; },
  };
  return ad;
}

function reset(indexTracks) {
  store.deleted = []; store.deletedIds = new Set(); store.overrides = new Map();
  store.setIndex({ tracks: indexTracks }, []);
}

describe('library-extra.json songs stay in the library on every sync', () => {
  beforeEach(() => reset([{ fileId: 'idx1', title: 'Index one', model: 'Suno 4.5 (chirp-auk / SG Fusion)', archive: '2025-08' }]));

  it('keeps extra songs that lack addedFromDrive across many pulls in a row', async () => {
    const ad = fakeAdapter({ version: 1, tracks: [rich('s1'), rich('s2', { model: 'Suno 5.5 (chirp-fenix)' })], deleted: [] });
    const sync = new SyncManager({ adapter: ad, store });
    for (let i = 0; i < 6; i++) {
      await sync.pullExtra();
      const ids = store.tracks.map((t) => t.fileId);
      expect(ids).toContain('s1');
      expect(ids).toContain('s2');
      expect(store.models).toContain('Suno 6-mini (chirp-goose)');
      expect(store.models).toContain('Suno 5.5 (chirp-fenix)');
      expect(store.archives).toContain('2026-11');
      expect(store.extraTracks.map((t) => t.fileId).sort()).toEqual(['s1', 's2']);
    }
  });

  it('indexIds lists only songs from library-index.json', async () => {
    const ad = fakeAdapter({ tracks: [rich('s1')], deleted: [] });
    const sync = new SyncManager({ adapter: ad, store });
    await sync.pullExtra();
    expect([...sync.indexIds()]).toEqual(['idx1']);
  });

  it('still drops an extra song once library-index.json contains it', async () => {
    const ad = fakeAdapter({ tracks: [rich('s1')], deleted: [] });
    const sync = new SyncManager({ adapter: ad, store });
    await sync.pullExtra();
    store.setIndex({ tracks: [{ fileId: 'idx1', title: 'Index one' }, rich('s1')] }, store.extraTracks.filter((t) => t.fileId !== 's1'));
    expect(store.tracks.filter((t) => t.fileId === 's1').length).toBe(1);
  });
});

describe('library-extra.json metadata is protected and kept current', () => {
  beforeEach(() => reset([{ fileId: 'idx1', title: 'Index one' }]));

  it('a blank Sync New Files stub never hides a fully described entry', () => {
    const stub = trackFromDriveFile({ id: 's1', name: 'Song s1.mp3', size: 10 });
    expect(extraRichness(stub)).toBe(0);
    const m = mergeExtraTracks([stub], [rich('s1')]);
    expect(m[0].lyrics).toBe('la la');
    expect(m[0].model).toBe('Suno 6-mini (chirp-goose)');
    const m2 = mergeExtraTracks([rich('s1')], [stub]);
    expect(m2[0].lyrics).toBe('la la');
  });

  it('pull picks up changed titles, models and lyrics for songs already known', async () => {
    const ad = fakeAdapter({ tracks: [rich('s1')], deleted: [] });
    const sync = new SyncManager({ adapter: ad, store });
    await sync.pullExtra();
    ad.data = { tracks: [rich('s1', { title: 'Renamed (Suno v6-mini)', model: 'Suno 6 (chirp-x)', lyrics: 'new words' })], deleted: [] };
    ad.modifiedTime = 't2';
    await sync.pullExtra();
    const t = store.byId.get('s1');
    expect(t.title).toBe('Renamed (Suno v6-mini)');
    expect(t.model).toBe('Suno 6 (chirp-x)');
    expect(t.lyrics).toBe('new words');
  });

  it('a device pushing a stub keeps the rich remote entry in Drive', async () => {
    const ad = fakeAdapter({ tracks: [rich('s1')], deleted: [{ fileId: 'gone', at: 5 }] });
    const sync = new SyncManager({ adapter: ad, store });
    store.extraTracks = [trackFromDriveFile({ id: 's1', name: 'Song s1.mp3' }), trackFromDriveFile({ id: 'n1', name: 'New one.mp3' })];
    await sync.pushExtra();
    const w = ad.writes[0];
    const s1 = w.tracks.find((t) => t.fileId === 's1');
    expect(s1.lyrics).toBe('la la');
    expect(s1.model).toBe('Suno 6-mini (chirp-goose)');
    expect(w.tracks.some((t) => t.fileId === 'n1')).toBe(true);
    expect(w.deleted).toEqual([{ fileId: 'gone', at: 5 }]);
  });

  it('the live check reads only the stamp while nothing changed', async () => {
    const ad = fakeAdapter({ tracks: [rich('s1')], deleted: [] });
    const sync = new SyncManager({ adapter: ad, store });
    await sync.pullExtra();
    const reads = ad.reads;
    expect(await sync.refreshExtraIfChanged()).toBe(false);
    expect(ad.reads).toBe(reads);
    ad.data = { tracks: [rich('s1'), rich('s3')], deleted: [] };
    ad.modifiedTime = 't3';
    await sync.refreshExtraIfChanged();
    expect(ad.reads).toBe(reads + 1);
    expect(store.byId.has('s3')).toBe(true);
  });

  it('extraTracksDiffer sees field changes', () => {
    expect(extraTracksDiffer([rich('a')], [rich('a')])).toBe(false);
    expect(extraTracksDiffer([rich('a')], [rich('a', { title: 'x' })])).toBe(true);
  });
});

describe('Source filter and model labels', () => {
  const sg = { fileId: 'g', title: 'SG song', model: 'Suno 4.5 (chirp-auk / SG Fusion)' };
  const sgPlus = { fileId: 'p', title: 'SG plus', model: 'Suno 4.5+ (chirp-bluejay / SG FusionPlus)' };
  const suno = { fileId: 'u', title: 'Direct (Suno v5.5)', model: 'Suno 5.5 (chirp-fenix)' };
  it('tells SongGenerator songs from direct Suno songs', () => {
    expect(trackSourceKind(sg)).toBe('sg');
    expect(trackSourceKind(sgPlus)).toBe('sg');
    expect(trackSourceKind(suno)).toBe('suno');
    expect(trackSourceKind({ title: 'No model (Suno v4.5-all)' })).toBe('suno');
    expect(trackSourceKind({ model: '', archive: 'SG' })).toBe('sg');
    expect(trackSourceKind({ model: '' })).toBe('');
  });
  it('filters the library by source', () => {
    const all = [sg, sgPlus, suno];
    expect(filterTracks(all, { filters: { ...defaultFilters(), source: 'suno' } }).map((t) => t.fileId)).toEqual(['u']);
    expect(filterTracks(all, { filters: { ...defaultFilters(), source: 'sg' } }).map((t) => t.fileId)).toEqual(['g', 'p']);
    expect(filterTracks(all, { filters: defaultFilters() }).length).toBe(3);
  });
  it('model labels drop the engine parenthesis but keep the exact model as the value', () => {
    expect(shortModel('Suno 6-mini (chirp-goose)')).toBe('Suno 6-mini');
    expect(shortModel('Suno 5.5 (chirp-fenix)')).toBe('Suno 5.5');
    expect(shortModel('Suno 4.5-all (chirp-auk)')).toBe('Suno 4.5-all');
    expect(shortModel('Suno 4.5+')).toBe('Suno 4.5+');
    expect(shortModel('Suno 4.5 (chirp-auk / SG Fusion)')).toBe('Suno 4.5');
  });
});
