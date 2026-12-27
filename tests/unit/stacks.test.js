import { describe, it, expect } from 'vitest';
import { stackBaseName, stackKey, buildStackedRows } from '../../src/library/stacks.js';
import { stackRowHtml, stackHeaderHtml } from '../../src/ui/trackList.js';

const tracks = [
  { fileId: '1', title: 'Horeini (remix up mix dry)', model: 'Suno 6.1', created: '2026-12-26' },
  { fileId: '2', title: 'Solo Track', model: 'Suno 6.1', created: '2026-12-25' },
  { fileId: '3', title: 'Horeini', model: 'Suno 6', created: '2026-12-20' },
  { fileId: '4', title: 'Horeini - Upmaster v2', model: 'Suno 6.1', created: '2026-12-21' },
  { fileId: '5', title: 'הורני השם דרכך (Warm Husky Smooth Power Dry)', model: 'Suno 6.1', created: '2026-12-22' },
  { fileId: '6', title: 'הוֹרֵנִי הַשֵּׁם דַּרְכֶּךָ (Suno v6.1)', model: 'Suno 6.1', created: '2026-12-23' },
  { fileId: '7', title: "הרניי ה' דרכך — High Sustained Octave", model: 'Suno 6.1', created: '2026-12-24' },
  { fileId: '8', title: "הרניי ה׳ דרכך", model: 'Suno 6.1', created: '2026-12-24' },
];

describe('song stacks by main title', () => {
  it('extracts the main title by stripping remix/dry/upmaster parens, dash qualifiers, numbers, and Hebrew nikud', () => {
    expect(stackBaseName('Horeini (remix up mix dry)')).toBe('Horeini');
    expect(stackBaseName('Horeini - Upmaster v2')).toBe('Horeini');
    expect(stackBaseName('Near (Remix) [0m00s-4m43s]')).toBe('Near');
    expect(stackBaseName('Near 2')).toBe('Near');
    expect(stackBaseName('Oh Father (2) (Suno v6)')).toBe('Oh Father');
    expect(stackBaseName('Look Father [3]')).toBe('Look Father');
    expect(stackBaseName("הרניי ה' דרכך — High Sustained Octave")).toBe("הרניי ה' דרכך");
    expect(stackKey('  Horeini (remix dry) ')).toBe('horeini');
    expect(stackKey('הוֹרֵנִי הַשֵּׁם דַּרְכֶּךָ')).toBe(stackKey('הורני השם דרכך'));
    expect(stackKey("הרניי ה׳ דרכך")).toBe(stackKey("הרניי ה' דרכך — High Sustained Octave"));
  });

  it('groups main-title variants into collapsed stacks while keeping singletons flat', () => {
    const { rows, stackCount } = buildStackedRows(tracks);
    expect(stackCount).toBe(3);
    expect(rows.map((r) => r.kind)).toEqual(['stack', 'track', 'stack', 'stack']);
    expect(rows[0]).toMatchObject({ label: 'Horeini', count: 3 });
    expect(rows[1].track.title).toBe('Solo Track');
    expect(rows[2]).toMatchObject({ label: 'הורני השם דרכך', count: 2 });
    expect(rows[3]).toMatchObject({ label: "הרניי ה' דרכך", count: 2 });
  });

  it('expands a stack into a header row followed by inStack rows with inStackLast on the final item', () => {
    const { rows } = buildStackedRows(tracks, new Set(['horeini']));
    expect(rows.map((r) => r.kind)).toEqual(['stack-header', 'track', 'track', 'track', 'track', 'stack', 'stack']);
    expect(rows[0]).toMatchObject({ label: 'Horeini', count: 3 });
    expect(rows[1].inStack).toBe(true);
    expect(rows[1].inStackLast).toBe(false);
    expect(rows[3].inStack).toBe(true);
    expect(rows[3].inStackLast).toBe(true);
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
    expect(card).toContain('Horeini');
    expect(card).toContain('3 songs');
    expect(card).toContain('<span>7</span>');
    const head = stackHeaderHtml({ key: 'horeini', label: 'Horeini', count: 3 });
    expect(head).toContain('data-testid="stack-header"');
    expect(head).toContain('Show less');
  });
});
