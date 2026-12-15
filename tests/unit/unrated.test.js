import { describe, it, expect } from 'vitest';
import { filterTracks, defaultFilters, activeFilterCount } from '../../src/library/query.js';

describe('Unrated filter', () => {
  const tracks = ['a', 'b', 'c', 'd'].map((id) => ({ fileId: id, title: id, created: '2026-01-01', durationSec: 100 }));
  // a: rated and played, b: unrated but played, c: unrated and unplayed, d: rated, never played
  const st = { a: { byDevice: { d: { plays: 3 } }, rating: 5 }, b: { byDevice: { d: { plays: 2 } } }, d: { rating: 2 } };
  const ids = (filters) => filterTracks(tracks, { filters, stateTracks: st }).map((t) => t.fileId);
  it('lists every song with no stars, played ones included', () => {
    expect(ids({ unrated: true })).toEqual(['b', 'c']);
  });
  it('combines with Unplayed and Liked, and counts as an active filter', () => {
    expect(ids({ unrated: true, unplayed: true })).toEqual(['c']);
    expect(defaultFilters().unrated).toBe(false);
    expect(activeFilterCount({ ...defaultFilters(), unrated: true })).toBe(1);
  });
  it('is off by default', () => { expect(ids({})).toEqual(['a', 'b', 'c', 'd']); });
});
