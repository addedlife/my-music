import { describe, it, expect } from 'vitest';
import { resolveModel, sunoVersionFromName, isUnknownModel, shortModel, rowSource, sourceInfo, trackSourceKind, SUNO_VERSION_NOT_RECORDED } from '../../src/utils/normalize.js';
import { filterTracks } from '../../src/library/query.js';
import { store } from '../../src/state/store.js';

describe('Suno songs whose model version was not recorded', () => {
  it('recognises the "Suno unknown" model strings and leaves real models alone', () => {
    expect(isUnknownModel('Suno unknown (chirp)')).toBe(true);
    expect(isUnknownModel('unknown')).toBe(true);
    expect(isUnknownModel('Suno 6 (chirp-hawk)')).toBe(false);
    expect(isUnknownModel('')).toBe(false);
  });

  it('labels a versionless Suno song "Suno (version not recorded)", never "Suno unknown" and never a guessed version', () => {
    const t = { model: 'Suno unknown (chirp)', title: 'Karov (Suno)', filename: 'Karov (Suno).mp3' };
    expect(resolveModel(t)).toBe(SUNO_VERSION_NOT_RECORDED);
    expect(rowSource(resolveModel(t))).toBe('Suno (version not recorded)');
    expect(shortModel(resolveModel(t))).toBe('Suno (version not recorded)');
    expect(sourceInfo({ model: resolveModel(t) })).toMatchObject({ known: true, label: 'Suno (version not recorded)' });
    expect(trackSourceKind({ ...t, model: resolveModel(t) })).toBe('suno');
  });

  it('uses the version named in the title or file name when there is one', () => {
    expect(sunoVersionFromName('Near (Remix) (3) (Suno v6-mini)')).toBe('Suno 6-mini');
    expect(sunoVersionFromName('Near (Remix) (3) (Suno v6-mini).mp3')).toBe('Suno 6-mini');
    expect(sunoVersionFromName('x (Suno v4.5-all)')).toBe('Suno 4.5-all');
    expect(sunoVersionFromName('x (Suno v4.5+)')).toBe('Suno 4.5+');
    expect(sunoVersionFromName('x (Suno v6-wild)')).toBe('Suno 6-wild');
    expect(sunoVersionFromName('x (Suno)')).toBe('');
    expect(resolveModel({ model: 'Suno unknown (chirp)', title: 'Song (Suno)', filename: 'Song (Suno v5.5).mp3' })).toBe('Suno 5.5');
  });

  it('returns every other model unchanged, including songs with no model', () => {
    expect(resolveModel({ model: 'Suno 4.5 (chirp-auk / SG Fusion)', title: 'A' })).toBe('Suno 4.5 (chirp-auk / SG Fusion)');
    expect(resolveModel({ model: 'Suno 6 (chirp-hawk)', title: 'B (Suno v5)' })).toBe('Suno 6 (chirp-hawk)');
    expect(resolveModel({ model: '', title: 'C' })).toBe('');
    expect(resolveModel(null)).toBe('');
  });

  it('the library loads such songs with the clean label, so the Models picker has no "Suno unknown"', () => {
    store.setDeleted([]);
    store.setIndex({ tracks: [
      { fileId: 'k1', title: 'Known (Suno v6)', model: 'Suno 6 (chirp-hawk)', archive: '2026-11' },
      { fileId: 'u1', title: 'Karov (Suno)', filename: 'Karov (Suno).mp3', model: 'Suno unknown (chirp)', archive: '2026-02' },
      { fileId: 'u2', title: 'Studio cut [0m00s-4m29s] (Suno)', model: 'Suno unknown (chirp)', archive: '2026-12' },
    ] }, []);
    expect(store.models).toEqual(['Suno (version not recorded)', 'Suno 6 (chirp-hawk)']);
    expect(store.models.some((m) => /unknown/i.test(m))).toBe(false);
    const picked = filterTracks(store.tracks, { filters: { models: ['Suno (version not recorded)'] } }).map((t) => t.fileId);
    expect(picked).toEqual(['u1', 'u2']);
  });
});
