import { describe, it, expect } from 'vitest';
import { driveFileId, driveFileUrl, safeTrackFilename } from '../../src/drive/fileActions.js';
import { trackMenuItems } from '../../src/ui/trackMenu.js';

describe('driveFileActions', () => {
  it('builds a direct Google Drive file URL for valid file IDs', () => {
    const track = { fileId: '1htWEo66JposXsJ9OLLeFk-0CofXzZtRj', title: 'Horeini' };
    expect(driveFileId(track)).toBe('1htWEo66JposXsJ9OLLeFk-0CofXzZtRj');
    expect(driveFileUrl(track)).toBe('https://drive.google.com/file/d/1htWEo66JposXsJ9OLLeFk-0CofXzZtRj/view?usp=drive_link');
    expect(driveFileUrl(track, { share: true })).toBe('https://drive.google.com/file/d/1htWEo66JposXsJ9OLLeFk-0CofXzZtRj/view?usp=sharing');
  });

  it('rejects mock or empty file IDs', () => {
    expect(driveFileUrl({ fileId: 'demo-1234567890' })).toBe('');
    expect(driveFileUrl({ fileId: '' })).toBe('');
    expect(driveFileUrl(null)).toBe('');
  });

  it('sanitizes track filenames while keeping Hebrew and appending .mp3', () => {
    expect(safeTrackFilename({ title: 'הוֹרֵנִי הַשֵּׁם: Take/1?' })).toBe('הוֹרֵנִי הַשֵּׁם Take 1.mp3');
    expect(safeTrackFilename({ title: 'Look Father.mp3' })).toBe('Look Father.mp3');
  });

  it('includes Show in Drive, Share, and Download items in trackMenuItems', () => {
    const track = { fileId: '1htWEo66JposXsJ9OLLeFk-0CofXzZtRj', title: 'Horeini' };
    const itemsNotOffline = trackMenuItems({ track, offline: false });
    expect(itemsNotOffline.some((i) => i.id === 'dl' && i.label === 'Download')).toBe(true);
    expect(itemsNotOffline.some((i) => i.id === 'share' && i.label === 'Share')).toBe(true);
    expect(itemsNotOffline.some((i) => i.id === 'drive' && i.label === 'Show in Drive')).toBe(true);

    const itemsOffline = trackMenuItems({ track, offline: true });
    expect(itemsOffline.some((i) => i.id === 'dlfile' && i.label === 'Download MP3')).toBe(true);
    expect(itemsOffline.some((i) => i.id === 'dl' && i.label === 'Remove Offline')).toBe(true);
  });
});
