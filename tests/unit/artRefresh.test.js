import { describe, it, expect } from 'vitest';
import { ArtManager } from '../../src/art/artManager.js';

// Which cached covers still match the file Drive has now? (md5 first, then modifiedTime, then size)
function mgr(entries, info, tracks) {
  const a = new ArtManager(); const byId = new Map(tracks.map((t) => [t.fileId, t]));
  a.attach({ getTrack: (id) => byId.get(id), getInfo: (id) => info.get(id) });
  for (const [k, v] of Object.entries(entries)) a.map.set(k, v);
  return a;
}
const T = (id, size) => ({ fileId: id, size });

describe('cover cache vs Drive listing', () => {
  it('md5 change with the same size invalidates; unchanged files stay valid', () => {
    const a = mgr({ 'f:a': { hash: 'h1', size: 100, fp: 'm1', at: Date.now() }, 'f:b': { hash: 'h2', size: 100, fp: 'm1', at: Date.now() } },
      new Map([['a', { size: 100, md5: 'm2', modifiedTime: 't' }], ['b', { size: 100, md5: 'm1', modifiedTime: 't' }]]), [T('a', 100), T('b', 100)]);
    expect(a.isValid(T('a', 100))).toBe(false); expect(a.isValid(T('b', 100))).toBe(true);
    expect(a.changedIds(new Map([['a', { size: 100, md5: 'm2' }], ['b', { size: 100, md5: 'm1' }]]))).toEqual(['a']);
  });
  it('old entries without a fingerprint fall back to size; Drive size beats a stale library index', () => {
    const a = mgr({ 'f:a': { hash: 'h1', size: 100, at: Date.now() } }, new Map([['a', { size: 150, md5: '', modifiedTime: '' }]]), [T('a', 100)]);
    expect(a.isValid(T('a', 100))).toBe(false);   // the index still says 100 but Drive has 150
    expect(a.changedIds(new Map([['a', { size: 150 }]]))).toEqual(['a']);
  });
  it('a saved "no cover" answer is dropped when the file changes, and expires after an hour', () => {
    const now = Date.now();
    const a = mgr({ 'f:a': { hash: null, size: 100, fp: 'm1', at: now }, 'f:b': { hash: null, size: 100, fp: 'm1', at: now - 2 * 3600e3 } },
      new Map([['a', { size: 100, md5: 'm1' }], ['b', { size: 100, md5: 'm1' }]]), [T('a', 100), T('b', 100)]);
    expect(a.isValid(T('a', 100))).toBe(true); expect(a.isValid(T('b', 100))).toBe(false);
    a.getInfo = () => ({ size: 100, md5: 'm9' }); expect(a.isValid(T('a', 100))).toBe(false);
  });
  it('invalidate forgets the cached entries', () => {
    const a = mgr({ 'f:a': { hash: 'h1', size: 1, fp: 'x', at: 1 } }, new Map(), [T('a', 1)]);
    a.invalidate(['a']); expect(a.map.has('f:a')).toBe(false);
  });
});
