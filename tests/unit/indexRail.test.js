import { describe, it, expect } from 'vitest';
import { groupOf, buildIndex } from '../../src/ui/indexRail.js';

describe('index rail grouping', () => {
  it('groups by first letter, folds accents, # for digits and symbols, alef for Hebrew', () => {
    expect(groupOf('Karov Hashem (43)')).toBe('K');
    expect(groupOf('  \u00C9tude')).toBe('E');
    expect(groupOf('(Intro) Hello')).toBe('#');
    expect(groupOf('43 Days')).toBe('#');
    expect(groupOf('\u2014\u2014')).toBe('#');
    expect(groupOf('')).toBe('#');
    expect(groupOf('\u05E9\u05B4\u05C1\u05D9\u05E8')).toBe('\u05D0');
  });
  it('finds the first row of each letter and skips empty letters to the next one present', () => {
    const items = ['1 One', 'Alpha', 'Apple', 'Cat', 'Dog', '\u05E9\u05D9\u05E8'].map((title) => ({ title }));
    const ix = buildIndex(items);
    expect(ix.first.get('#')).toBe(0);
    expect(ix.first.get('A')).toBe(1);
    expect(ix.target('B')).toBe(3); // no B, goes to C
    expect(ix.target('Z')).toBe(5); // nothing after Z but the Hebrew group
    expect(ix.letters.length).toBe(28);
    expect(buildIndex(items.slice(0, 5)).letters.length).toBe(27); // no Hebrew, no alef on the rail
  });
});
