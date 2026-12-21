// Suno song pages live at https://suno.com/song/<songId>. The library stores that
// Suno track ID on each song as songId. Drive file IDs, demo IDs and blank values
// are not Suno IDs, so they never produce a link.

const SUNO_SONG_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when value is a Suno track ID in UUID form. */
export function isSunoSongId(value) {
  return typeof value === 'string' && SUNO_SONG_ID_RE.test(value.trim());
}

/** The Suno song ID on a library track, or '' when it is missing or not a UUID. */
export function sunoSongId(track) {
  const id = track && typeof track === 'object' ? String(track.songId || '').trim() : '';
  return isSunoSongId(id) ? id.toLowerCase() : '';
}

/** https://suno.com/song/<songId> when the track has a valid Suno ID, otherwise ''. */
export function sunoSongUrl(track) {
  const id = sunoSongId(track);
  return id ? 'https://suno.com/song/' + id : '';
}

/** Open a Suno song page in a new tab. Call this from the tap that chose the menu item. */
export function openSunoSong(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('https://suno.com/song/')) return false;
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => a.remove(), 500);
  return true;
}
