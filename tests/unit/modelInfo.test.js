import { describe, it, expect } from 'vitest';
import { modelInfo, sourceInfo, shortModel } from '../../src/utils/normalize.js';
import { mustStayLeft, resetSideways } from '../../src/ui/noDrift.js';

describe('modelInfo: where a song came from', () => {
  it('reads the SongGenerator.io path out of the real model strings', () => {
    expect(modelInfo('Suno 4.5 (chirp-auk / SG Fusion)')).toEqual({ raw: 'Suno 4.5 (chirp-auk / SG Fusion)', name: 'Suno 4.5', engine: 'chirp-auk', via: 'SG Fusion', label: 'Suno 4.5 (chirp-auk, via SG Fusion)' });
    const plus = modelInfo('Suno 4.5+ (chirp-bluejay / SG FusionPlus)');
    expect(plus.label).toBe('Suno 4.5+ (chirp-bluejay, via SG FusionPlus)');
    expect(plus.engine).toBe('chirp-bluejay');
  });
  it('handles a path with no engine name and any order', () => {
    expect(modelInfo('Suno 4.5 (SG Fusion)').label).toBe('Suno 4.5 (via SG Fusion)');
    expect(modelInfo('Suno 4.5 (SG Fusion / chirp-auk)')).toMatchObject({ engine: 'chirp-auk', via: 'SG Fusion', label: 'Suno 4.5 (chirp-auk, via SG Fusion)' });
    expect(modelInfo('Suno 4.5 (SongGenerator Fusion)').label).toBe('Suno 4.5 (via SG Fusion)');
  });
  it('keeps a model with no SongGenerator path exactly as written', () => {
    expect(modelInfo('Model Alpha (demo)').label).toBe('Model Alpha (demo)');
    expect(modelInfo('Suno 4.5').label).toBe('Suno 4.5');
    expect(modelInfo('')).toMatchObject({ label: '', via: '' });
    expect(modelInfo(undefined).label).toBe('');
    expect(shortModel('Suno 4.5 (chirp-auk / SG Fusion)')).toBe('Suno 4.5'); // list rows stay short
  });
  it('gives older songs a plain fallback', () => {
    expect(sourceInfo({ model: 'Suno 4.5 (chirp-auk / SG Fusion)' })).toEqual({ known: true, label: 'Suno 4.5 (chirp-auk, via SG Fusion)', engine: 'chirp-auk' });
    expect(sourceInfo({ model: '' })).toMatchObject({ known: false, label: 'Model not recorded' });
    expect(sourceInfo({ model: '', addedFromDrive: true })).toMatchObject({ known: false, label: 'Added from Drive, model not recorded' });
    expect(sourceInfo(null).known).toBe(false);
  });
});

describe('noDrift: the screen can always come back', () => {
  const el = (scrollLeft) => ({ scrollLeft });
  it('flags boxes that are shifted sideways, but not ones meant to scroll sideways', () => {
    expect(mustStayLeft(el(40), () => ({ overflowX: 'hidden' }))).toBe(true);
    expect(mustStayLeft(el(40), () => ({ overflowX: 'visible' }))).toBe(true);
    expect(mustStayLeft(el(40), () => ({ overflowX: 'auto' }))).toBe(false);
    expect(mustStayLeft(el(0), () => ({ overflowX: 'hidden' }))).toBe(false);
    expect(mustStayLeft(null)).toBe(false);
  });
  it('resetSideways puts every drifted box back and says how many it moved', () => {
    const a = el(30), b = el(0), c = { scrollLeft: 12 };
    const doc = { scrollingElement: c, querySelectorAll: () => [a, b] };
    globalThis.getComputedStyle = () => ({ overflowX: 'hidden' });
    expect(resetSideways(doc)).toBe(2);
    expect([a.scrollLeft, b.scrollLeft, c.scrollLeft]).toEqual([0, 0, 0]);
    delete globalThis.getComputedStyle;
  });
});
