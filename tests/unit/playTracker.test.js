import { describe, it, expect } from 'vitest';
import { PlaySession, playThreshold, listenDelta, wallDelta } from '../../src/audio/playTracker.js';

describe('play / skip tracking', () => {
  it('threshold is min(30s, 50% of duration)', () => {
    expect(playThreshold(240)).toBe(30); expect(playThreshold(40)).toBe(20); expect(playThreshold(1.5)).toBe(0.75); expect(playThreshold(0)).toBe(30);
  });
  it('counts one play per session once the threshold is reached', () => {
    const s = new PlaySession('t', 240);
    s.addListened(29); expect(s.shouldCountPlay()).toBe(false);
    s.addListened(1.5); expect(s.shouldCountPlay()).toBe(true);
    s.markCounted(); s.addListened(100); expect(s.shouldCountPlay()).toBe(false);
    expect(s.isSkip()).toBe(false);
  });
  it('treats an early skip after >2s as a skip, but not a <2s tap', () => {
    const quick = new PlaySession('t', 240); quick.addListened(1.2); expect(quick.isSkip()).toBe(false);
    const skip = new PlaySession('t', 240); skip.addListened(12); expect(skip.isSkip()).toBe(true);
    const long = new PlaySession('t', 240); long.addListened(31); expect(long.isSkip()).toBe(false);
  });
  it('ignores seeks when measuring listened time and commits listen deltas once', () => {
    expect(listenDelta(10, 10.25)).toBeCloseTo(0.25); expect(listenDelta(10, 60)).toBe(0); expect(listenDelta(60, 10)).toBe(0);
    const s = new PlaySession('t', 100); s.addListened(5);
    expect(s.takeUncommittedListen()).toBe(5); expect(s.takeUncommittedListen()).toBe(0);
    s.addListened(2); expect(s.takeUncommittedListen()).toBe(2);
  });
  it('counts listening time in wall-clock seconds, not media seconds (edge case 4)', () => {
    expect(wallDelta(1, 2)).toBeCloseTo(0.5); expect(wallDelta(1, 1)).toBe(1); expect(wallDelta(1, 0.75)).toBeCloseTo(1.333, 2);
    // at 2x, a 3s media jump is normal playback, not a seek
    expect(listenDelta(10, 13, 2)).toBe(3); expect(listenDelta(10, 13, 1)).toBe(0);
    // 60 media-seconds at 2x in 0.5s ticks
    const s = new PlaySession('t', 240);
    for (let i = 0; i < 60; i++) { const md = listenDelta(i * 1, i * 1 + 1, 2); s.addListened(md, wallDelta(md, 2)); }
    expect(s.listened).toBe(60);          // media time still drives play counting
    expect(s.takeUncommittedListen()).toBe(30); // but listenSec gets 30 real seconds
  });
});
