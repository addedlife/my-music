import { describe, it, expect } from 'vitest';
import { targetSubfolderFor, folderDisplayLabel } from '../../src/drive/downloadFolder.js';

describe('downloadFolder', () => {
  it('uses MusicMan subfolder unless the chosen folder is already named MusicMan', () => {
    expect(targetSubfolderFor('Downloads')).toBe('MusicMan');
    expect(targetSubfolderFor('Music')).toBe('MusicMan');
    expect(targetSubfolderFor('MusicMan')).toBe('');
    expect(targetSubfolderFor('musicman')).toBe('');
  });

  it('formats display labels cleanly', () => {
    expect(folderDisplayLabel({ handle: { name: 'Downloads' }, subfolder: 'MusicMan' })).toBe('Downloads / MusicMan');
    expect(folderDisplayLabel({ handle: { name: 'MusicMan' }, subfolder: '' })).toBe('MusicMan');
    expect(folderDisplayLabel(null)).toBe('');
  });
});
