import { describe, it, expect } from 'vitest';
import { mergeExtraTracks } from '../../src/drive/adapter.js';

describe('app-owned supplemental index (library-extra.json, edge case 2)', () => {
  it('unions local and remote extras by fileId', () => {
    const m = mergeExtraTracks([{ fileId: 'a' }, { fileId: 'b' }], [{ fileId: 'b' }, { fileId: 'c' }]);
    expect(m.map((t) => t.fileId)).toEqual(['a', 'b', 'c']);
  });
  it('drops songs the main library-index.json now contains', () => {
    const m = mergeExtraTracks([{ fileId: 'a' }], [{ fileId: 'c' }, null, {}], new Set(['a']));
    expect(m.map((t) => t.fileId)).toEqual(['c']);
  });
});
