import { describe, it, expect } from 'vitest';
import { PlaySession, playThreshold, listenDelta } from '../../src/audio/playTracker.js';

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
});
