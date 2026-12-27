import { describe, it, expect } from 'vitest';
import { stackBaseName, stackKey, buildStackedRows } from '../../src/library/stacks.js';
import { stackRowHtml, stackHeaderHtml } from '../../src/ui/trackList.js';

const tracks = [
  { fileId: '1', title: 'Oh Father (48)', model: 'Suno 6', created: '2026-12-26' },
  { fileId: '2', title: 'Solo Track', model: 'Suno 6.1', created: '2026-12-25' },
  { fileId: '3', title: 'Oh Father', model: 'Suno 6', created: '2026-12-20' },
  { fileId: '4', title: 'Oh Father (2)', model: 'Suno 6', created: '2026-12-21' },
  { fileId: '5', title: 'הורני השם דרכך (2)', model: 'Suno 6.1', created: '2026-12-22' },
  { fileId: '6', title: 'הורני השם דרכך (Suno v6.1)', model: 'Suno 6.1', created: '2026-12-23' },
];

describe('song stacks by name', () => {
  it('strips trailing version numbers and Suno model suffixes to find base name', () => {
    expect(stackBaseName('Oh Father (48)')).toBe('Oh Father');
    expect(stackBaseName('Oh Father (2) (Suno v6)')).toBe('Oh Father');
    expect(stackBaseName('Look Father [3]')).toBe('Look Father');
    expect(stackBaseName('הורני השם דרכך (2)')).toBe('הורני השם דרכך');
    expect(stackKey('  Oh   Father (12) ')).toBe('oh father');
  });

  it('groups multi-version songs into collapsed stacks while keeping singletons flat', () => {
    const { rows, stackCount } = buildStackedRows(tracks);
    expect(stackCount).toBe(2);
    expect(rows.map((r) => r.kind)).toEqual(['stack', 'track', 'stack']);
    expect(rows[0]).toMatchObject({ label: 'Oh Father', count: 3 });
    expect(rows[1].track.title).toBe('Solo Track');
    expect(rows[2]).toMatchObject({ label: 'הורני השם דרכך', count: 2 });
  });

  it('expands a stack into a header row followed by its inStack tracks', () => {
    const { rows } = buildStackedRows(tracks, new Set(['oh father']));
    expect(rows.map((r) => r.kind)).toEqual(['stack-header', 'track', 'track', 'track', 'track', 'stack']);
    expect(rows[0]).toMatchObject({ label: 'Oh Father', count: 3 });
    expect(rows[1].inStack).toBe(true);
    expect(rows[4].inStack).toBe(false);
  });

  it('renders collapsed stack card and expanded stack header markup', () => {
    const { rows } = buildStackedRows(tracks);
    const ctx = {
      store: { stats: (id) => ({ plays: id === '1' ? 5 : id === '3' ? 2 : 0 }) },
      engine: { currentId: '', isPlaying: false },
    };
    const card = stackRowHtml(rows[0], ctx);
    expect(card).toContain('data-testid="stack-row"');
    expect(card).toContain('Oh Father');
    expect(card).toContain('3 songs');
    expect(card).toContain('<span>7</span>');
    const head = stackHeaderHtml({ key: 'oh father', label: 'Oh Father', count: 3 });
    expect(head).toContain('data-testid="stack-header"');
    expect(head).toContain('Show less');
  });
});
