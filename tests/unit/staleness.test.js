import { describe, it, expect } from 'vitest';
import { isStaleRecord, computeStale, canAutoRefresh } from '../../src/offline/staleness.js';

describe('stale offline copies', () => {
  it('size differs from what Drive says now', () => {
    expect(isStaleRecord({ size: 100, srcSize: 100 }, { size: 120 })).toBe(true);
    expect(isStaleRecord({ size: 100, srcSize: 100 }, { size: 100 })).toBe(false);
  });
  it('copies saved by an older app version fall back to the blob size (real Drive only)', () => {
    expect(isStaleRecord({ size: 100 }, { size: 120 })).toBe(true);
    expect(isStaleRecord({ size: 100 }, { size: 120 }, { trustBlobSize: false })).toBe(false);
  });
  it('modifiedTime change marks stale even when size is equal; uses no clock', () => {
    expect(isStaleRecord({ size: 5, srcSize: 5, srcMod: 'A' }, { size: 5, modifiedTime: 'B' })).toBe(true);
    expect(isStaleRecord({ size: 5, srcSize: 5, srcMod: 'A' }, { size: 5, modifiedTime: 'A' })).toBe(false);
    expect(isStaleRecord({ size: 5, srcSize: 5 }, { size: 5, modifiedTime: 'B' })).toBe(false); // nothing recorded to compare with
  });
  it('computeStale prefers Drive info over the index and ignores songs no longer in the library', () => {
    const byId = new Map([['a', { size: 10 }], ['b', { size: 10 }], ['c', { size: 0 }]]);
    const info = new Map([['b', { size: 11, modifiedTime: '' }]]);
    const recs = [{ fileId: 'a', size: 10, srcSize: 10 }, { fileId: 'b', size: 10, srcSize: 10 }, { fileId: 'c', size: 9, srcSize: 9 }, { fileId: 'gone', size: 1, srcSize: 1 }];
    expect(computeStale(recs, byId, info)).toEqual(['b']);
  });
  it('auto refresh: Wi-Fi yes, cellular/data-saver/offline no, phones without the API wait for play', () => {
    expect(canAutoRefresh({ onLine: true, connection: { type: 'wifi' }, userAgent: 'Android Mobile' })).toBe(true);
    expect(canAutoRefresh({ onLine: true, connection: { type: 'cellular' } })).toBe(false);
    expect(canAutoRefresh({ onLine: true, connection: { type: 'wifi', saveData: true } })).toBe(false);
    expect(canAutoRefresh({ onLine: false, userAgent: 'X11 Linux Chrome' })).toBe(false);
    expect(canAutoRefresh({ onLine: true, userAgent: 'X11; Linux x86_64 Chrome/140' })).toBe(true);
    expect(canAutoRefresh({ onLine: true, userAgent: 'iPhone; CPU iPhone OS 18' })).toBe(false);
    expect(canAutoRefresh({ onLine: true, userAgent: 'Macintosh; Intel Mac OS X', maxTouchPoints: 5 })).toBe(false);
    expect(canAutoRefresh({ onLine: true, userAgent: 'Macintosh; Intel Mac OS X', maxTouchPoints: 0 })).toBe(true);
  });
});
