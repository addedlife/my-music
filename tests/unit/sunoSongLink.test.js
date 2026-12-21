import { describe, it, expect } from 'vitest';
import { isSunoSongId, sunoSongId, sunoSongUrl } from '../../src/suno/songLink.js';
import { trackMenuItems } from '../../src/ui/trackMenu.js';

const SUNO_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const DRIVE_ID = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';

describe('Suno song IDs', () => {
  it('accepts a UUID song ID and builds the Suno song URL', () => {
    expect(isSunoSongId(SUNO_ID)).toBe(true);
    expect(isSunoSongId(SUNO_ID.toUpperCase())).toBe(true);
    expect(sunoSongId({ songId: SUNO_ID })).toBe(SUNO_ID);
    expect(sunoSongUrl({ songId: '  ' + SUNO_ID.toUpperCase() + '  ' })).toBe('https://suno.com/song/' + SUNO_ID);
  });

  it('rejects missing, empty, demo and Drive file IDs', () => {
    expect(isSunoSongId('')).toBe(false);
    expect(isSunoSongId(null)).toBe(false);
    expect(isSunoSongId('demo-song-1')).toBe(false);
    expect(isSunoSongId(DRIVE_ID)).toBe(false);
    expect(sunoSongUrl({ songId: '' })).toBe('');
    expect(sunoSongUrl({ songId: DRIVE_ID })).toBe('');
    expect(sunoSongUrl({ fileId: DRIVE_ID })).toBe('');
    expect(sunoSongUrl({ songId: 'demo-song-4' })).toBe('');
    expect(sunoSongUrl(null)).toBe('');
  });
});

describe('song three-dot menu items', () => {
  it('includes Open in Suno when the track has a valid Suno song ID', () => {
    const items = trackMenuItems({ track: { fileId: 'f1', songId: SUNO_ID } });
    const suno = items.find((it) => it.id === 'suno');
    expect(suno).toMatchObject({ label: 'Open in Suno', icon: 'external', testid: 'menu-open-suno' });
    expect(sunoSongUrl({ songId: SUNO_ID })).toBe('https://suno.com/song/' + SUNO_ID);
  });

  it('omits Open in Suno when the track has no valid Suno song ID', () => {
    for (const track of [
      { fileId: 'f1', songId: '' },
      { fileId: 'f1' },
      { fileId: DRIVE_ID, songId: DRIVE_ID },
      { fileId: 'demo-001', songId: 'demo-song-1' },
      null,
    ]) {
      expect(trackMenuItems({ track }).some((it) => it.id === 'suno' || it.label === 'Open in Suno')).toBe(false);
    }
  });
});
