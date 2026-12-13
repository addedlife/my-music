import { describe, it, expect } from 'vitest';
import { makeDoubleTap } from '../../src/ui/doubleTap.js';

describe('double tap', () => {
  it('fires on the second tap on the same thing inside the window, then resets', () => {
    const dt = makeDoubleTap(380);
    expect(dt('a', 1000)).toBe(false);
    expect(dt('a', 1300)).toBe(true);
    expect(dt('a', 1400)).toBe(false); // a third tap starts a new pair
    expect(dt('a', 1500)).toBe(true);
  });
  it('ignores slow taps and taps on different songs', () => {
    const dt = makeDoubleTap(380);
    expect(dt('a', 1000)).toBe(false);
    expect(dt('a', 1500)).toBe(false);
    expect(dt('b', 1600)).toBe(false);
    expect(dt('a', 1700)).toBe(false);
  });
});
