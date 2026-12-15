import { describe, it, expect } from 'vitest';
import { prevAction, pushHistory, HISTORY_MAX } from '../../src/audio/playHistory.js';

describe('playback history stack', () => {
  it('pushHistory ignores blanks and a repeat of the newest entry, and is capped', () => {
    expect(pushHistory([], null)).toEqual([]);
    expect(pushHistory(['a'], 'a')).toEqual(['a']);
    expect(pushHistory(['a'], 'b')).toEqual(['a', 'b']);
    const big = Array.from({ length: HISTORY_MAX }, (_, i) => 's' + i);
    const next = pushHistory(big, 'new'); expect(next.length).toBe(HISTORY_MAX); expect(next[next.length - 1]).toBe('new'); expect(next[0]).toBe('s1');
  });
  it('more than 3 s in: restart, whatever else is true', () => {
    expect(prevAction({ history: ['x'], queue: ['x', 'y'], index: 1, currentTime: 3.5, currentId: 'y' })).toEqual({ type: 'restart' });
    expect(prevAction({ history: ['x'], queue: ['x', 'y'], index: 1, currentTime: 3, currentId: 'y' })).toMatchObject({ type: 'history', id: 'x' });
  });
  it('returns to the song that really played before, even when the queue neighbour is different (Unplayed pick, shuffle, new list)', () => {
    // played A, then tapped C in an Unplayed list [C, D, E]: the queue has nothing before C, but A played
    const a = prevAction({ history: ['A'], queue: ['C', 'D', 'E'], index: 0, currentTime: 1, currentId: 'C' });
    expect(a).toEqual({ type: 'history', id: 'A', history: [] });
    // walking back keeps walking: A, B, C played, now on D
    let h = ['A', 'B', 'C'];
    const r1 = prevAction({ history: h, queue: ['D'], index: 0, currentTime: 0, currentId: 'D' }); expect(r1.id).toBe('C');
    const r2 = prevAction({ history: r1.history, queue: ['C'], index: 0, currentTime: 0, currentId: 'C' }); expect(r2.id).toBe('B');
  });
  it('never returns to the song that is already playing', () => {
    expect(prevAction({ history: ['A', 'B'], queue: ['B'], index: 0, currentTime: 0, currentId: 'B' })).toMatchObject({ id: 'A' });
  });
  it('with no history it steps back in the queue, wraps under repeat all, else restarts', () => {
    expect(prevAction({ history: [], queue: ['a', 'b', 'c'], index: 2, currentTime: 0, currentId: 'c' })).toEqual({ type: 'queue', index: 1 });
    expect(prevAction({ history: [], queue: ['a', 'b', 'c'], index: 0, currentTime: 0, repeat: 'all', currentId: 'a' })).toEqual({ type: 'queue', index: 2 });
    expect(prevAction({ history: [], queue: ['a', 'b', 'c'], index: 0, currentTime: 0, repeat: 'off', currentId: 'a' })).toEqual({ type: 'restart' });
  });
});
