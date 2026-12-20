import { describe, it, expect } from 'vitest';
import { parseTrackTime, trackAddedAt, isJustAdded, extraIdSet, formatUploadedAgo, JUST_ADDED_MS } from '../../src/library/justAdded.js';

const NOW = Date.parse('2026-12-20T18:00:00');

describe('just-added timestamps from Drive upload time', () => {
  it('reads explicit upload fields, then Drive createdTime, and ignores Suno created', () => {
    expect(trackAddedAt({ uploadedAt: '2026-12-20T16:30:00Z' })).toBe(Date.parse('2026-12-20T16:30:00Z'));
    expect(trackAddedAt({ addedAt: '2026-12-20T16:00:00Z' })).toBe(Date.parse('2026-12-20T16:00:00Z'));
    expect(trackAddedAt({ createdTime: '2026-12-20T15:00:00.000Z' })).toBe(Date.parse('2026-12-20T15:00:00.000Z'));
    const driveInfo = new Map([['song-1', { createdTime: '2026-12-20T17:10:00.000Z' }]]);
    expect(trackAddedAt({ fileId: 'song-1', created: '2026-11-01 07:25' }, driveInfo)).toBe(Date.parse('2026-12-20T17:10:00.000Z'));
    expect(trackAddedAt({ created: '2026-12-20 14:30' })).toBe(0);
  });

  it('treats missing, blank and date-only values as unknown', () => {
    expect(parseTrackTime('')).toBe(0);
    expect(parseTrackTime(null)).toBe(0);
    expect(parseTrackTime('2026-12-20')).toBe(0);
    expect(trackAddedAt({ fileId: 'x', title: 'No time' })).toBe(0);
    expect(trackAddedAt({ created: '2026-12-20' })).toBe(0);
  });

  it('marks extra songs uploaded within five hours even when Suno created is months old', () => {
    const extraIds = extraIdSet([{ fileId: 'fresh' }, { fileId: 'old' }, { fileId: 'bare' }, { fileId: 'indexish' }]);
    const driveInfo = new Map([['fresh', { createdTime: new Date(NOW - 40 * 60e3).toISOString() }]]);
    const fresh = { fileId: 'fresh', created: '2026-11-01 07:25' };
    const added = { fileId: 'fresh', addedAt: new Date(NOW - 2 * 3600e3).toISOString() };
    const stale = { fileId: 'old', addedAt: new Date(NOW - 7 * 3600e3).toISOString() };
    const week = { fileId: 'old', created: new Date(NOW - 7 * 24 * 3600e3).toISOString() };
    const bare = { fileId: 'bare', title: 'Old extra' };
    expect(isJustAdded(fresh, { now: NOW, extraIds, driveInfo })).toBe(true);
    expect(isJustAdded(added, { now: NOW, extraIds })).toBe(true);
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

describe('uploaded-ago labels', () => {
  it('formats compact relative upload times', () => {
    expect(formatUploadedAgo(NOW - 10e3, NOW)).toBe('uploaded just now');
    expect(formatUploadedAgo(NOW - 5 * 60e3, NOW)).toBe('uploaded 5m ago');
    expect(formatUploadedAgo(NOW - 3 * 3600e3, NOW)).toBe('uploaded 3h ago');
    expect(formatUploadedAgo(NOW - 2 * 86400e3, NOW)).toBe('uploaded 2d ago');
    expect(formatUploadedAgo(0, NOW)).toBe('');
    expect(formatUploadedAgo(null, NOW)).toBe('');
  });
});
