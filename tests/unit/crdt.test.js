import { describe, it, expect } from 'vitest';
import * as C from '../../src/state/crdt.js';

describe('CRDT player state', () => {
  it('keeps concurrent offline plays from two devices', () => {
    const base = C.createEmptyState();
    const a = structuredClone(base), b = structuredClone(base);
    C.recordEvent(a, { trackId: 't1', deviceId: 'ipad', type: 'play', at: 1000 });
    C.recordEvent(a, { trackId: 't1', deviceId: 'ipad', type: 'play', at: 2000 });
    C.recordEvent(b, { trackId: 't1', deviceId: 'phone', type: 'play', at: 1500 });
    C.addListen(a, 't1', 'ipad', 100); C.addListen(b, 't1', 'phone', 40);
    const m = C.mergePlayerState(a, b);
    const s = C.getTrackStats(m.tracks.t1);
    expect(s.plays).toBe(3); expect(s.listenSec).toBe(140); expect(s.lastPlayed).toBe(2000);
    expect(m.recentHistory).toHaveLength(3);
    // merge is idempotent and commutative
    expect(C.getTrackStats(C.mergePlayerState(m, a).tracks.t1).plays).toBe(3);
    expect(C.mergePlayerState(b, a).tracks).toEqual(m.tracks);
  });
  it('resolves rating/liked/notes with field-level LWW', () => {
    const a = C.createEmptyState(), b = C.createEmptyState();
    C.setRating(a, 't', 3, 100); C.setRating(b, 't', 5, 200);
    C.setLiked(a, 't', true, 300); C.setLiked(b, 't', false, 250);
    C.setNotes(a, 't', 'old', 10); C.setNotes(b, 't', 'new', 20);
    const m = C.mergePlayerState(a, b);
    expect(m.tracks.t.rating).toBe(5); expect(m.tracks.t.liked).toBe(true); expect(m.tracks.t.notes).toBe('new');
    expect(C.mergePlayerState(b, a).tracks.t).toEqual(m.tracks.t);
  });
  it('tie-breaks equal timestamps deterministically', () => {
    const a = C.createEmptyState(), b = C.createEmptyState();
    C.setRating(a, 't', 2, 500); C.setRating(b, 't', 4, 500);
    expect(C.mergePlayerState(a, b).tracks.t.rating).toBe(C.mergePlayerState(b, a).tracks.t.rating);
  });
  it('handles playlist tombstones and prunes them after 30 days', () => {
    const a = C.createEmptyState();
    C.createPlaylist(a, 'Shabbos', 1000, 'p1'); C.addToPlaylist(a, 'p1', ['x', 'y'], 1100);
    const b = structuredClone(a);
    C.deletePlaylist(b, 'p1', 2000);
    C.renamePlaylist(a, 'p1', 'Renamed earlier', 1500);
    const m = C.mergePlayerState(a, b, 3000);
    expect(m.playlists.p1.deletedAt).toBeGreaterThan(0);
    expect(C.livePlaylists(m)).toHaveLength(0);
    // edit after delete wins (resurrect)
    const c = structuredClone(a); C.renamePlaylist(c, 'p1', 'Later edit', 5000);
    expect(C.livePlaylists(C.mergePlayerState(b, c, 6000))).toHaveLength(1);
    // pruned after TTL
    const late = 2000 + C.TOMBSTONE_TTL_MS + 1;
    expect(C.mergePlayerState(b, C.createEmptyState(), late).playlists.p1).toBeUndefined();
  });
  it('unions history by id, newest first, capped at 500', () => {
    const a = C.createEmptyState(), b = C.createEmptyState();
    for (let i = 0; i < 400; i++) C.recordEvent(a, { trackId: 't', deviceId: 'A', type: 'play', at: i * 2, id: 'a' + i });
    for (let i = 0; i < 400; i++) C.recordEvent(b, { trackId: 't', deviceId: 'B', type: 'skip', at: i * 2 + 1, id: 'b' + i });
    const m = C.mergePlayerState(a, b);
    expect(m.recentHistory).toHaveLength(500);
    expect(m.recentHistory[0].at).toBe(799);
    for (let i = 1; i < m.recentHistory.length; i++) expect(m.recentHistory[i - 1].at).toBeGreaterThanOrEqual(m.recentHistory[i].at);
    expect(new Set(m.recentHistory.map((e) => e.id)).size).toBe(500);
    const again = C.mergePlayerState(m, m);
    expect(again.recentHistory).toHaveLength(500);
  });
  it('sanitizes imported JSON and rejects junk', () => {
    expect(() => C.sanitizeState({ foo: 1 })).toThrow();
    const s = C.sanitizeState({ tracks: { t: { rating: 9, byDevice: { d: { plays: '2' } } } }, playlists: {} });
    expect(s.tracks.t.rating).toBe(5); expect(C.getTrackStats(s.tracks.t).plays).toBe(2);
  });
});
