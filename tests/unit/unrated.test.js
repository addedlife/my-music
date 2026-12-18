import { describe, it, expect } from 'vitest';
import { filterTracks, defaultFilters, activeFilterCount } from '../../src/library/query.js';

describe('Unrated filter', () => {
  const tracks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => ({
    fileId: id, title: id, created: '2026-01-01', durationSec: 100,
    model: i % 2 === 0 ? 'Suno 5.5 (chirp-fenix)' : 'Suno 6-mini (chirp-goose)',
  }));
  // a: rated 5 and played
  // b: played (plays: 2), rating missing -> unrated, INCLUDED
  // c: unplayed, rating missing -> unrated, INCLUDED
  // d: rated 2, never played -> rated, EXCLUDED
  // e: played (plays: 7), rating 0 -> unrated, INCLUDED
  // f: played (plays: 4), rating null -> unrated, INCLUDED
  const st = {
    a: { byDevice: { d: { plays: 3 } }, rating: 5 },
    b: { byDevice: { d: { plays: 2 } } },
    d: { rating: 2 },
    e: { byDevice: { d: { plays: 7 } }, rating: 0 },
    f: { byDevice: { d: { plays: 4 } }, rating: null },
  };
  const ids = (filters) => filterTracks(tracks, { filters, stateTracks: st }).map((t) => t.fileId);

  it('includes every song with no stars (missing, 0, or null), even when played, and excludes rated songs', () => {
    expect(ids({ unrated: true })).toEqual(['b', 'c', 'e', 'f']);
  });

  it('excludes all 1-5 star ratings regardless of play count', () => {
    const allRatedTracks = [1, 2, 3, 4, 5].map((r) => ({ fileId: 'r' + r, title: 'r' + r, created: '2026-01-01', durationSec: 60 }));
    const ratedSt = Object.fromEntries([1, 2, 3, 4, 5].map((r) => ['r' + r, { byDevice: { d: { plays: r } }, rating: r }]));
    expect(filterTracks(allRatedTracks, { filters: { unrated: true }, stateTracks: ratedSt })).toEqual([]);
  });

  it('combines cleanly with Unplayed and multi-model filters, and counts as an active filter', () => {
    expect(ids({ unrated: true, unplayed: true })).toEqual(['c']);
    expect(ids({ unrated: true, models: ['Suno 6-mini (chirp-goose)'] })).toEqual(['b', 'f']);
    expect(defaultFilters().unrated).toBe(false);
    expect(activeFilterCount({ ...defaultFilters(), unrated: true })).toBe(1);
  });

  it('is off by default', () => {
    expect(ids({})).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
  });
});
