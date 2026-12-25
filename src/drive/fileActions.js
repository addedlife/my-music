// Helpers for opening a song's specific Google Drive file, saving a real MP3 file
// to the device's Downloads folder, and sharing the audio file or its Drive link.

const DRIVE_ID_RE = /^[A-Za-z0-9_-]{10,}$/;

/** Valid Google Drive file ID for a track, or '' for mock/missing IDs. */
export function driveFileId(track) {
  const id = track && typeof track === 'object' ? String(track.fileId || '').trim() : '';
  if (!id || id.startsWith('demo-') || id.startsWith('mock-')) return '';
  return DRIVE_ID_RE.test(id) ? id : '';
}

/** Direct Google Drive URL focusing/highlighting this specific file. */
export function driveFileUrl(track, { share = false } = {}) {
  const id = driveFileId(track);
  if (!id) return '';
  return 'https://drive.google.com/file/d/' + encodeURIComponent(id) + '/view' + (share ? '?usp=sharing' : '?usp=drive_link');
}

/** Open a Google Drive file URL in a new tab. */
export function openDriveFile(url) {
  if (!url || typeof url !== 'string' || !url.startsWith('https://drive.google.com/')) return false;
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

/** Clean filesystem-safe MP3 filename for a track. */
export function safeTrackFilename(track) {
  const raw = (track && (track.title || track.filename)) ? String(track.title || track.filename) : 'song';
  let name = raw
    .replace(/[\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name) name = 'song';
  if (!/\.(mp3|m4a|wav|ogg|flac|aac)$/i.test(name)) name += '.mp3';
  return name;
}

/** Wrap a playable audio Blob as a real File for Web Share API. */
export function makeAudioFile(blob, track) {
  const filename = safeTrackFilename(track);
  const type = (blob && blob.type && String(blob.type).startsWith('audio/')) ? blob.type : 'audio/mpeg';
  return new File([blob], filename, { type });
}

/** True when the browser supports native sharing of this audio File. */
export function canShareFile(file) {
  try {
    return typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}
