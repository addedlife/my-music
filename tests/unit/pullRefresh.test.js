import { describe, it, expect } from 'vitest';
import { resistedPull, pullReady, shouldTrackPull, PULL_THRESHOLD, PULL_MAX } from '../../src/ui/pullRefresh.js';

describe('Library pull-to-refresh gesture math', () => {
  it('only starts a pull at the top, moving down, not sideways', () => {
    expect(shouldTrackPull({ scrollTop: 0, dy: 20, dx: 2 })).toBe(true);
    expect(shouldTrackPull({ scrollTop: 40, dy: 20, dx: 2 })).toBe(false);
    expect(shouldTrackPull({ scrollTop: 0, dy: -20, dx: 0 })).toBe(false);
    expect(shouldTrackPull({ scrollTop: 0, dy: 20, dx: 30 })).toBe(false);
    expect(shouldTrackPull({ scrollTop: 0, dy: 20, dx: 0, fromField: true })).toBe(false);
    expect(shouldTrackPull({ scrollTop: 0, dy: 20, dx: 0, busy: true })).toBe(false);
  });

  it('applies resistance and a release threshold', () => {
    expect(resistedPull(0)).toBe(0);
    expect(resistedPull(40)).toBeGreaterThan(10);
    expect(resistedPull(400)).toBe(PULL_MAX);
    expect(pullReady(PULL_THRESHOLD - 1)).toBe(false);
    expect(pullReady(PULL_THRESHOLD)).toBe(true);
  });
});
