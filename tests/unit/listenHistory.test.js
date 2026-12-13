import { describe, it, expect } from 'vitest';
import { createEmptyState, recordEvent, addListen, mergePlayerState, reconcileHistoryListen, updateEventListen, getTrackStats } from '../../src/state/crdt.js';
import { listeningMetrics } from '../../src/library/metrics.js';

const NOW = Date.now();
const tracks = Array.from({ length: 23 }, (_, i) => ({ fileId: 's' + i, title: 'Song ' + i }));
const totalListen = (s) => tracks.reduce((a, t) => a + getTrackStats(s.tracks[t.fileId]).listenSec, 0);

// 23 plays today. Each song lasts ~157 s and is heard to the end, but the old code wrote only the
// ~34 s up to the play threshold into history, while the per-song total got the whole session.
function oldData() {
  const s = createEmptyState();
  tracks.forEach((t, i) => {
    const at = NOW - (i + 1) * 60000;
    recordEvent(s, { trackId: t.fileId, deviceId: 'phone', type: 'play', at, listenSec: 34 });
    addListen(s, t.fileId, 'phone', 156.5);
  });
  return s;
}

describe('listening time: top total vs history', () => {
  it('reproduces the mismatch, and the one-time repair makes the numbers agree', () => {
    const s = oldData();
    const before = { top: totalListen(s), m: listeningMetrics({ tracks, state: s, now: NOW }) };
    console.log('BEFORE top', Math.round(before.top), 's; week', Math.round(before.m.week.sec), 's; 30 days', Math.round(before.m.month.sec), 's; plays', before.m.month.plays);
    expect(before.m.month.plays).toBe(23);
    expect(before.top).toBeGreaterThan(before.m.month.sec * 4);

    expect(reconcileHistoryListen(s)).toBe(23);
    const after = { top: totalListen(s), m: listeningMetrics({ tracks, state: s, now: NOW }) };
    console.log('AFTER  top', Math.round(after.top), 's; week', Math.round(after.m.week.sec), 's; 30 days', Math.round(after.m.month.sec), 's; plays', after.m.month.plays);
    expect(Math.abs(after.top - after.m.month.sec)).toBeLessThan(23); // rounding to whole seconds per event
    expect(Math.abs(after.top - after.m.week.sec)).toBeLessThan(23);

    // idempotent
    const snapshot = JSON.stringify(s.recentHistory);
    expect(reconcileHistoryListen(s)).toBe(0);
    expect(JSON.stringify(s.recentHistory)).toBe(snapshot);
  });

  it('the repair adds the missing time to the newest play of that song, on its own device', () => {
    const s = createEmptyState();
    recordEvent(s, { trackId: 's0', deviceId: 'a', type: 'play', at: NOW - 9000, listenSec: 30 });
    recordEvent(s, { trackId: 's0', deviceId: 'b', type: 'play', at: NOW - 1000, listenSec: 30 });
    addListen(s, 's0', 'a', 100); addListen(s, 's0', 'b', 80);
    reconcileHistoryListen(s);
    const [newest, older] = s.recentHistory;
    expect(newest.deviceId).toBe('b'); expect(newest.listenSec).toBe(150);
    expect(older.listenSec).toBe(30);
  });

  it('merging keeps the larger listen time for the same event, whichever copy comes first', () => {
    const a = createEmptyState(); const ev = recordEvent(a, { trackId: 's0', deviceId: 'a', type: 'play', at: NOW, listenSec: 30 });
    const b = JSON.parse(JSON.stringify(a));
    updateEventListen(b, ev.id, 150);
    expect(mergePlayerState(a, b).recentHistory[0].listenSec).toBe(150);
    expect(mergePlayerState(b, a).recentHistory[0].listenSec).toBe(150);
    // a device that repaired, merged with one that has not, stays repaired
    const fixed = oldData(); reconcileHistoryListen(fixed);
    const stale = JSON.parse(JSON.stringify(fixed)); stale.recentHistory.forEach((e) => { e.listenSec = 34; });
    const m = mergePlayerState(stale, fixed);
    expect(m.recentHistory.every((e) => e.listenSec > 100)).toBe(true);
    expect(reconcileHistoryListen(m)).toBe(0);
  });

  it('updateEventListen never lowers a value', () => {
    const s = createEmptyState(); const ev = recordEvent(s, { trackId: 's0', deviceId: 'a', type: 'play', listenSec: 40 });
    expect(updateEventListen(s, ev.id, 20)).toBe(false);
    expect(updateEventListen(s, ev.id, 90)).toBe(true);
    expect(s.recentHistory[0].listenSec).toBe(90);
  });
});
