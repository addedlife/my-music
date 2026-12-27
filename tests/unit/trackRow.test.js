import { describe, it, expect } from 'vitest';
import { trackRowHtml } from '../../src/ui/trackList.js';

function makeCtx(plays = 0) {
  return {
    store: {
      stats: () => ({ plays, rating: 0, liked: false }),
      offline: new Set(),
      downloading: new Set(),
      extraTracks: [],
      driveInfo: {},
    },
    engine: { currentId: '', isPlaying: false },
  };
}

describe('trackRowHtml inline play count', () => {
  const track = { fileId: 'f1', title: 'Horeini', model: 'Suno 6.1', archive: 'Suno', durationText: '3:37' };

  it('shows 0 play count dimmed for unplayed songs', () => {
    const html = trackRowHtml(track, makeCtx(0));
    expect(html).toContain('data-testid="row-plays"');
    expect(html).toContain('class="row-plays zero"');
    expect(html).toContain('title="0 plays"');
    expect(html).toContain('<span>0</span>');
  });

  it('shows the exact play count for played songs', () => {
    const html = trackRowHtml(track, makeCtx(12));
    expect(html).toContain('class="row-plays"');
    expect(html).toContain('title="12 plays"');
    expect(html).toContain('<span>12</span>');
  });
});
