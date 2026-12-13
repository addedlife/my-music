import { describe, it, expect } from 'vitest';
import { stripNikud, normalizeText, buildSearchString, matchesQuery, formatDuration, parseDuration, escapeHtml, isSectionHeader } from '../../src/utils/normalize.js';
import { filterTracks, sortTracks } from '../../src/library/query.js';

describe('Hebrew normalization & search', () => {
  it('strips nikud and cantillation', () => {
    expect(stripNikud('שִׁיר בְּדִיקָה')).toBe('שיר בדיקה');
    expect(stripNikud('חָנֵינִי אֱלֹקִים')).toBe('חניני אלקים');
    expect(stripNikud('כָּל־הַיּוֹם')).toBe('כל היום');
  });
  it('matches unvoweled queries against voweled lyrics, case-insensitively', () => {
    const s = buildSearchString({ title: 'Teshuva', lyrics: '[Verse 1]\nחָנֵינִי אֱלֹקִים כְּחַסְדֶּךָ\nHave mercy', style: 'Pop BALLAD' });
    expect(matchesQuery(s, 'אלקים')).toBe(true);
    expect(matchesQuery(s, 'כחסדך mercy')).toBe(true);
    expect(matchesQuery(s, 'ballad')).toBe(true);
    expect(matchesQuery(s, 'TESHUVA')).toBe(true);
    expect(matchesQuery(s, 'disco')).toBe(false);
    expect(matchesQuery(s, '')).toBe(true);
  });
  it('formats & parses durations, escapes HTML', () => {
    expect(formatDuration(242)).toBe('4:02'); expect(formatDuration(3725)).toBe('1:02:05'); expect(formatDuration(NaN)).toBe('0:00');
    expect(parseDuration('4:02')).toBe(242);
    expect(escapeHtml('<a href="x">&\'</a>')).toBe('&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;');
    expect(isSectionHeader('[Chorus]')).toBe(true); expect(isSectionHeader('Chorus')).toBe(false);
    expect(normalizeText('  Héllo   WORLD ')).toBe('hello world');
  });
  it('filters and sorts the library', () => {
    const tracks = [
      { fileId: 'a', title: 'אוֹר', created: '2025-01-01', durationSec: 100, model: 'M1', archive: '2025' },
      { fileId: 'b', title: 'Bravo', created: '2026-01-01', durationSec: 300, model: 'M2', archive: '2026' },
    ];
    const search = new Map(tracks.map((t) => [t.fileId, buildSearchString(t)]));
    const st = { a: { byDevice: { d: { plays: 3 } }, rating: 5 } };
    expect(filterTracks(tracks, { query: 'אור', searchIndex: search }).map((t) => t.fileId)).toEqual(['a']);
    expect(filterTracks(tracks, { filters: { unplayed: true }, stateTracks: st, searchIndex: search }).map((t) => t.fileId)).toEqual(['b']);
    expect(filterTracks(tracks, { filters: { minRating: 4 }, stateTracks: st, searchIndex: search }).map((t) => t.fileId)).toEqual(['a']);
    expect(sortTracks(tracks, 'newest', st)[0].fileId).toBe('b');
    expect(sortTracks(tracks, 'plays', st)[0].fileId).toBe('a');
    expect(sortTracks(tracks, 'duration', st)[0].fileId).toBe('b');
  });
});
