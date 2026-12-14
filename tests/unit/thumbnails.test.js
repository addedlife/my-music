import { describe, it, expect, vi } from 'vitest';
import { DriveThumbnails, THUMB_MEMORY_KEY } from '../../src/drive/thumbnails.js';

const memStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _map: m };
};
const cover = () => ({ hash: 'h1', blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }) });

function setup({ marks = {}, coverOf, setThumbnail } = {}) {
  const storage = memStorage();
  const state = { marks: { ...marks }, writes: [] };
  const adapter = {
    hasValidToken: () => true,
    hasEditAccess: () => true,
    listThumbState: vi.fn(async () => Object.keys(state.marks).map((id) => ({ id, appProperties: state.marks[id] ? { mmThumb: state.marks[id] } : {} }))),
    setThumbnail: setThumbnail || vi.fn(async (id, { hash }) => { state.writes.push(id); state.marks[id] = hash; return { id }; }),
  };
  const art = { hashFor: () => null, coverOf: coverOf || vi.fn(async () => cover()) }; // hash unknown, like after a reload
  const tracks = () => Object.keys(state.marks).map((fileId) => ({ fileId }));
  const thumbs = new DriveThumbnails({ adapter, art, tracks, gapMs: 0, storage });
  return { thumbs, adapter, art, storage, state };
}

describe('Drive thumbnails stay finished', () => {
  it('a marked song with an unknown cover hash is done without reading its cover', async () => {
    const { thumbs, adapter, art } = setup({ marks: { a: 'old-hash', b: 'older-hash' } });
    expect(await thumbs.run()).toBe('done');
    expect(thumbs.snapshot()).toMatchObject({ state: 'done', done: 2, total: 2, skipped: 0, failed: 0 });
    expect(art.coverOf).not.toHaveBeenCalled();
    expect(adapter.setThumbnail).not.toHaveBeenCalled();
    // a later background check (schedule/authchange/driveinfo) is the cheap listing only and stays done
    expect(await thumbs.run()).toBe('done');
    expect(thumbs.snapshot()).toMatchObject({ state: 'done', done: 2, total: 2 });
    expect(art.coverOf).not.toHaveBeenCalled();
    expect(adapter.listThumbState).toHaveBeenCalledTimes(2);
  });

  it('a song with no cover is remembered and skipped on later passes, even manual ones', async () => {
    const coverOf = vi.fn(async () => null);
    const { thumbs, storage } = setup({ marks: { a: '' }, coverOf });
    expect(await thumbs.run()).toBe('done');
    expect(thumbs.snapshot()).toMatchObject({ done: 0, skipped: 1, total: 1 });
    const remembered = JSON.parse(storage.getItem(THUMB_MEMORY_KEY));
    expect(remembered.a.reason).toBe('no-cover');
    expect(remembered.a.at).toBeGreaterThan(0);
    expect(await thumbs.run()).toBe('done');
    expect(await thumbs.run({ manual: true })).toBe('done');
    expect(coverOf).toHaveBeenCalledTimes(1);
    expect(thumbs.snapshot()).toMatchObject({ state: 'done', skipped: 1 });
    // a forced recheck (the file changed) looks again
    thumbs.force.add('a');
    expect(await thumbs.run()).toBe('done');
    expect(coverOf).toHaveBeenCalledTimes(2);
  });

  it('a failed song is remembered, never auto-retried, and the manual run retries it', async () => {
    let fail = true;
    const setThumbnail = vi.fn(async (id, { hash }) => {
      if (fail) { const e = new Error('nope'); e.status = 400; throw e; }
      return { id, appProperties: { mmThumb: hash } };
    });
    const { thumbs, storage } = setup({ marks: { a: '' }, setThumbnail });
    expect(await thumbs.run()).toBe('done');
    expect(thumbs.snapshot()).toMatchObject({ state: 'done', done: 0, failed: 1 });
    expect(JSON.parse(storage.getItem(THUMB_MEMORY_KEY)).a.reason).toBe('failed');
    expect(thumbs.timer).toBeFalsy(); // no 5-minute auto-retry schedule
    expect(await thumbs.run()).toBe('done'); // background pass skips it
    expect(setThumbnail).toHaveBeenCalledTimes(1);
    fail = false;
    expect(await thumbs.run({ manual: true })).toBe('done'); // manual run clears remembered failures
    expect(setThumbnail).toHaveBeenCalledTimes(2);
    expect(thumbs.snapshot()).toMatchObject({ state: 'done', done: 1, failed: 0 });
    expect(JSON.parse(storage.getItem(THUMB_MEMORY_KEY)).a).toBeUndefined();
  });

  it('five failures in a row stop the pass with no auto-retry scheduled', async () => {
    const setThumbnail = vi.fn(async () => { const e = new Error('nope'); e.status = 400; throw e; });
    const { thumbs } = setup({ marks: { a: '', b: '', c: '', d: '', e: '', f: '' }, setThumbnail });
    expect(await thumbs.run()).toBe('error');
    expect(thumbs.snapshot().failed).toBe(5);
    expect(thumbs.timer).toBeFalsy();
  });
});
