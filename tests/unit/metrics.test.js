import { describe, it, expect } from 'vitest';
import { listeningMetrics } from '../../src/library/metrics.js';
import { createEmptyState, recordEvent, setRating, HISTORY_CAP } from '../../src/state/crdt.js';

const DAY = 86400000;
const NOW = new Date(2026, 11, 13, 15, 0, 0).getTime();
const tracks = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => ({ fileId: id, title: 'T' + id }));
const ev = (s, trackId, type, ago, listenSec = 100) => recordEvent(s, { trackId, deviceId: 'dev', type, at: NOW - ago, listenSec });

function build() {
  const s = createEmptyState();
  // a: 3 plays this week; b: 2 plays last week + 1 skip; c: 1 play 20 days ago, 3 skips; d: only skips; e, f: untouched
  ev(s, 'a', 'play', 1 * DAY); ev(s, 'a', 'play', 2 * DAY); ev(s, 'a', 'play', 3 * DAY, 200);
  ev(s, 'b', 'play', 9 * DAY); ev(s, 'b', 'play', 10 * DAY); ev(s, 'b', 'skip', 6 * DAY, 20);
  ev(s, 'c', 'play', 20 * DAY); ev(s, 'c', 'skip', 5 * DAY, 10); ev(s, 'c', 'skip', 4 * DAY, 10); ev(s, 'c', 'skip', 4 * DAY + 5, 10);
  ev(s, 'd', 'skip', 2 * DAY, 5);
  ev(s, 'old', 'play', 40 * DAY);
  setRating(s, 'a', 5); setRating(s, 'b', 4); setRating(s, 'c', 2);
  return s;
}

describe('listening metrics', () => {
  const m = listeningMetrics({ tracks, state: build(), now: NOW });
  it('most played, most skipped with skip rate', () => {
    expect(m.played.map((x) => x.t.fileId)).toEqual(['a', 'b', 'c']);
    expect(m.skipped.map((x) => x.t.fileId)).toEqual(['c', 'd', 'b']); // ties on skips: higher skip rate first
    expect(m.skipped[0].t.fileId).toBe('c'); expect(m.skipped[0].rate).toBeCloseTo(3 / 4);
    expect(m.skipRate).toBeCloseTo(5 / 11); // 5 skips, 6 plays among songs still in the library
  });
  it('never played counts songs with zero plays, including skip-only ones', () => {
    expect(m.neverPlayed.map((x) => x.t.fileId)).toEqual(['d', 'e', 'f']);
  });
  it('top rated vs unrated', () => {
    expect(m.topRated.map((x) => x.t.fileId)).toEqual(['a', 'b']);
    expect(m.unrated.map((x) => x.t.fileId)).toEqual(['d', 'e', 'f']);
  });
  it('rising = most plays in the last 7 days; recent = last played order, one row per song', () => {
    expect(m.rising.map((x) => [x.t.fileId, x.n])).toEqual([['a', 3]]);
    expect(m.recent.map((x) => x.t.fileId)).toEqual(['a', 'b', 'c']);
  });
  it('listening time: this week, last week, 30 days, 14-day trend', () => {
    expect(m.week.sec).toBe(100 + 100 + 200 + 20 + 10 + 10 + 10 + 5);
    expect(m.week.prevSec).toBe(200); // b's two plays 9 and 10 days ago
    expect(m.week.delta).toBeCloseTo((m.week.sec - 200) / 200);
    expect(m.month.sec).toBe(m.week.sec + 200 + 100); // + last week + c's play 20 days ago
    expect(m.month.truncated).toBe(false);
    expect(m.days).toHaveLength(14);
    expect(m.days[13].sec).toBe(0); expect(m.days[12].sec).toBe(100); // yesterday: a
  });
  it('flags a 30-day window cut short by the capped history', () => {
    const s = createEmptyState();
    for (let i = 0; i < HISTORY_CAP + 20; i++) ev(s, 'a', 'play', i * 3600000, 60);
    const t = listeningMetrics({ tracks, state: s, now: NOW });
    expect(t.month.truncated).toBe(true);
  });
  it('is safe on an empty library state', () => {
    const e = listeningMetrics({ tracks: [], state: createEmptyState(), now: NOW });
    expect(e.played).toEqual([]); expect(e.week.delta).toBeNull(); expect(e.skipRate).toBe(0);
  });
});
