import { describe, it, expect } from 'vitest';
import { filterTracks, sortTracks, defaultFilters, activeFilterCount, selectedModels, toggleModel } from '../../src/library/query.js';
import { buildSearchString } from '../../src/utils/normalize.js';

describe('Multi-select model filter', () => {
  const M1 = 'Suno 4.5 (chirp-auk / SG Fusion)';
  const M2 = 'Suno 5.5 (chirp-fenix)';
  const M3 = 'Suno 6-mini (chirp-goose)';
  const M4 = 'Suno 4.5-all (chirp-auk)';

  const tracks = [
    { fileId: 't1', title: 'Alpha', created: '2026-01-01', durationSec: 120, model: M1, archive: 'SG' },
    { fileId: 't2', title: 'Beta', created: '2026-02-01', durationSec: 150, model: M2, archive: 'Suno' },
    { fileId: 't3', title: 'Gamma', created: '2026-03-01', durationSec: 180, model: M3, archive: 'Suno' },
    { fileId: 't4', title: 'Delta', created: '2026-04-01', durationSec: 200, model: M4, archive: 'Suno' },
    { fileId: 't5', title: 'Epsilon', created: '2026-05-01', durationSec: 90, model: '', archive: 'New' },
  ];
  const st = {
    t1: { byDevice: { d: { plays: 2 } }, rating: 0 },
    t2: { byDevice: { d: { plays: 5 } }, rating: 4 },
    t3: { byDevice: { d: { plays: 1 } }, rating: 0 },
    t4: { byDevice: { d: { plays: 0 } }, rating: 0 },
  };
  const searchIndex = new Map(tracks.map((t) => [t.fileId, buildSearchString(t)]));
  const ids = (opts) => filterTracks(tracks, { stateTracks: st, searchIndex, ...opts }).map((t) => t.fileId);

  it('returns all tracks when no models are selected', () => {
    expect(ids({ filters: { models: [] } })).toEqual(['t1', 't2', 't3', 't4', 't5']);
    expect(activeFilterCount(defaultFilters())).toBe(0);
  });

  it('filters by 1, 2, or 3+ selected models', () => {
    expect(ids({ filters: { models: [M2] } })).toEqual(['t2']);
    expect(ids({ filters: { models: [M1, M3] } })).toEqual(['t1', 't3']);
    expect(ids({ filters: { models: [M1, M2, M4] } })).toEqual(['t1', 't2', 't4']);
  });

  it('toggles individual models on and off cleanly and clears back to All', () => {
    let sel = [];
    sel = toggleModel(sel, M1);
    expect(sel).toEqual([M1]);
    sel = toggleModel(sel, M3);
    expect(sel).toEqual([M1, M3]);
    sel = toggleModel(sel, M1);
    expect(sel).toEqual([M3]);
    sel = toggleModel(sel, M3);
    expect(sel).toEqual([]);
  });

  it('preserves backward compatibility with legacy single-string filters.model', () => {
    expect(selectedModels({ model: M2, models: [] })).toEqual([M2]);
    expect(ids({ filters: { model: M2 } })).toEqual(['t2']);
    expect(activeFilterCount({ ...defaultFilters(), model: M2 })).toBe(1);
    expect(activeFilterCount({ ...defaultFilters(), models: [M1, M2, M3] })).toBe(1);
  });

  it('combines multi-model selection with Unrated, Source, Search, and Sort', () => {
    // M2 (rated 4) + M3 (unrated, played) + M4 (unrated, unplayed) with unrated=true -> t3, t4
    const matched = filterTracks(tracks, {
      filters: { models: [M2, M3, M4], unrated: true, source: 'suno' },
      stateTracks: st,
      searchIndex,
    });
    expect(matched.map((t) => t.fileId)).toEqual(['t3', 't4']);
    expect(sortTracks(matched, 'newest', st).map((t) => t.fileId)).toEqual(['t4', 't3']);
    expect(ids({ query: 'gam', filters: { models: [M1, M3] } })).toEqual(['t3']);
  });
});
