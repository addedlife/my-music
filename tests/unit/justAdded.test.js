import { describe, it, expect } from 'vitest';
import { parseTrackTime, trackAddedAt, isJustAdded, extraIdSet, JUST_ADDED_MS } from '../../src/library/justAdded.js';

const NOW = Date.parse('2026-12-20T18:00:00');

describe('just-added timestamps from library-extra.json', () => {
  it('reads explicit addedAt, then createdTime, then created', () => {
    expect(trackAddedAt({ addedAt: '2026-12-20T16:00:00Z' })).toBe(Date.parse('2026-12-20T16:00:00Z'));
    expect(trackAddedAt({ createdTime: '2026-12-20T15:00:00.000Z' })).toBe(Date.parse('2026-12-20T15:00:00.000Z'));
    const local = trackAddedAt({ created: '2026-12-20 14:30' });
    expect(local).toBe(new Date(2026, 11, 20, 14, 30).getTime());
  });

  it('treats missing, blank and date-only values as unknown', () => {
    expect(parseTrackTime('')).toBe(0);
    expect(parseTrackTime(null)).toBe(0);
    expect(parseTrackTime('2026-12-20')).toBe(0);
    expect(trackAddedAt({ fileId: 'x', title: 'No time' })).toBe(0);
    expect(trackAddedAt({ created: '2026-12-20' })).toBe(0);
  });

  it('marks extra songs added within five hours and leaves older or undated songs unmarked', () => {
    const extraIds = extraIdSet([{ fileId: 'fresh' }, { fileId: 'old' }, { fileId: 'bare' }, { fileId: 'indexish' }]);
    const fresh = { fileId: 'fresh', addedAt: new Date(NOW - 2 * 3600e3).toISOString() };
    const edge = { fileId: 'fresh', created: new Date(NOW - JUST_ADDED_MS + 60e3).toISOString() };
    const stale = { fileId: 'old', addedAt: new Date(NOW - 7 * 3600e3).toISOString() };
    const week = { fileId: 'old', created: new Date(NOW - 7 * 24 * 3600e3).toISOString() };
    const bare = { fileId: 'bare', title: 'Old extra' };
    expect(isJustAdded(fresh, { now: NOW, extraIds })).toBe(true);
    expect(isJustAdded(edge, { now: NOW, extraIds })).toBe(true);
    expect(isJustAdded(stale, { now: NOW, extraIds })).toBe(false);
    expect(isJustAdded(week, { now: NOW, extraIds })).toBe(false);
    expect(isJustAdded(bare, { now: NOW, extraIds })).toBe(false);
    expect(isJustAdded({ fileId: 'indexish', addedAt: new Date(NOW - 3600e3).toISOString() }, { now: NOW, extraIds: extraIdSet([{ fileId: 'fresh' }]) })).toBe(false);
  });

  it('clears the mark once the song has been played', () => {
    const extraIds = extraIdSet([{ fileId: 'fresh' }]);
    const fresh = { fileId: 'fresh', addedAt: new Date(NOW - 30 * 60e3).toISOString() };
    expect(isJustAdded(fresh, { now: NOW, extraIds, played: false })).toBe(true);
    expect(isJustAdded(fresh, { now: NOW, extraIds, played: true })).toBe(false);
  });
});
