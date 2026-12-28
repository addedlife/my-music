import { describe, it, expect } from 'vitest';
import { filterTracks, sortTracks, SORTS } from '../../src/library/query.js';
import { buildSearchString } from '../../src/utils/normalize.js';

const ids = (tracks) => tracks.map((t) => t.fileId);

describe('Recently Uploaded sort', () => {
  it('lists Recently Uploaded next to Newest and Oldest', () => {
    expect(SORTS.map((s) => s.id)).toEqual(['title', 'newest', 'oldest', 'uploaded', 'rating', 'mmRating', 'plays', 'duration']);
    expect(SORTS.find((s) => s.id === 'uploaded').label).toBe('Recently Uploaded');
  });

  it('prefers ISO uploadedAt, then other upload fields, then Drive createdTime', () => {
    const tracks = [
      { fileId: 'added', title: 'Added Field', addedAt: '2026-12-18T10:00:00Z', created: '2026-01-01 10:00' },
      { fileId: 'iso', title: 'ISO Upload', uploadedAt: '2026-12-20T22:15:44Z', addedAt: '2026-12-01T00:00:00Z', created: '2025-06-01 10:00' },
      { fileId: 'drive', title: 'Drive Time', created: '2025-01-01 10:00' },
      { fileId: 'older-iso', title: 'Older ISO', uploadedAt: '2026-12-19T08:00:00Z', created: '2026-12-21 10:00' },
    ];
    const driveInfo = new Map([['drive', { createdTime: '2026-12-19T12:00:00Z' }]]);
    expect(ids(sortTracks(tracks, 'uploaded', {}, { driveInfo }))).toEqual(['iso', 'drive', 'older-iso', 'added']);
  });

  it('falls back to library-extra.json reverse array order, then created', () => {
    const extraTracks = [
      { fileId: 'ex-first', title: 'Extra First', created: '2026-03-01 10:00' },
      { fileId: 'ex-last', title: 'Extra Last', created: '2026-02-01 10:00' },
    ];
    const tracks = [
      { fileId: 'idx-old', title: 'Index Old', created: '2024-01-01 10:00' },
      { fileId: 'ex-first', title: 'Extra First', created: '2026-03-01 10:00' },
      { fileId: 'idx-new', title: 'Index New', created: '2025-06-01 10:00' },
      { fileId: 'ex-last', title: 'Extra Last', created: '2026-02-01 10:00' },
      { fileId: 'iso', title: 'ISO Upload', uploadedAt: '2026-12-20T22:15:44Z', created: '2024-12-01 10:00' },
    ];
    expect(ids(sortTracks(tracks, 'uploaded', {}, { extraTracks }))).toEqual(['iso', 'ex-last', 'ex-first', 'idx-new', 'idx-old']);
  });

  it('keeps Recently Uploaded order through search and filters', () => {
    const tracks = [
      { fileId: 'a', title: 'Harbor Lights', uploadedAt: '2026-12-20T22:15:44Z', created: '2025-01-01', model: 'M1', archive: '2026' },
      { fileId: 'b', title: 'Harbor Song', uploadedAt: '2026-12-18T10:00:00Z', created: '2026-06-01', model: 'M1', archive: '2026' },
      { fileId: 'c', title: 'River Song', uploadedAt: '2026-12-21T01:00:00Z', created: '2026-07-01', model: 'M2', archive: '2026' },
    ];
    const searchIndex = new Map(tracks.map((t) => [t.fileId, buildSearchString(t)]));
    const matched = filterTracks(tracks, { query: 'harbor', filters: { models: ['M1'] }, searchIndex });
    expect(ids(sortTracks(matched, 'uploaded'))).toEqual(['a', 'b']);
  });
});
