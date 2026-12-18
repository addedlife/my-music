// Audio blob validation and MIME normalization for iOS Safari / WebKit reliability.
// Google Drive ?alt=media and IndexedDB can return Blobs with empty or application/octet-stream
// MIME types, or stale IndexedDB-backed Blob handles that AVPlayer rejects. Reading the bytes into
// a fresh in-memory Blob with a verified audio/* MIME type prevents those playback failures and
// catches empty, truncated, or HTML/JSON error responses before they enter or poison the cache.

export class InvalidAudioError extends Error {
  constructor(msg) {
    super(msg || 'Invalid audio data');
    this.name = 'InvalidAudioError';
  }
}

const EXT_MIME = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

function normalizeAudioType(type) {
  const clean = String(type || '').split(';')[0].trim().toLowerCase();
  if (!clean) return '';
  if (clean === 'audio/mp3' || clean === 'audio/x-mp3' || clean === 'audio/x-mpeg') return 'audio/mpeg';
  if (clean === 'audio/x-wav' || clean === 'audio/wave') return 'audio/wav';
  if (clean === 'audio/x-m4a') return 'audio/mp4';
  if (clean.startsWith('audio/')) return clean;
  return '';
}

function looksLikeTextError(bytes) {
  let i = 0;
  // Skip UTF-8 BOM if present
  if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) i = 3;
  // Skip leading ASCII whitespace
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x09 || bytes[i] === 0x0A || bytes[i] === 0x0D)) i++;
  if (i >= bytes.length) return false;
  const slice = bytes.subarray(i, Math.min(bytes.length, i + 96));
  let head = '';
  for (let k = 0; k < slice.length; k++) {
    const c = slice[k];
    if (c === 0) return false; // binary
    head += String.fromCharCode(c);
  }
  const low = head.toLowerCase();
  if (low.startsWith('<!doctype') || low.startsWith('<html') || low.startsWith('<head') || low.startsWith('<body') || low.startsWith('<?xml') || low.startsWith('<script') || low.startsWith('<!--')) {
    return true;
  }
  if (low.startsWith('{') && /"(error|status|message)"s*:/.test(low)) {
    return true;
  }
  return false;
}

export function inferAudioMime(bytes, { filename = '', type = '' } = {}) {
  const b = bytes instanceof Uint8Array ? bytes : (bytes ? new Uint8Array(bytes) : null);
  if (b && b.length >= 4) {
    if (looksLikeTextError(b)) return null;
    // RIFF....WAVE
    if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
        b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return 'audio/wav';
    // ID3 tag (MP3)
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg';
    // OggS
    if (b[0] === 0x4F && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg';
    // fLaC
    if (b[0] === 0x66 && b[1] === 0x4C && b[2] === 0x61 && b[3] === 0x43) return 'audio/flac';
    // ISO BMFF (M4A / MP4): ....ftyp
    if (b.length >= 8 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'audio/mp4';
    // Raw MP3 frame sync (11 set bits, valid MPEG version != 01, valid layer != 00)
    if (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0 && (b[1] & 0x18) !== 0x08 && (b[1] & 0x06) !== 0x00) return 'audio/mpeg';
  }
  const extMatch = String(filename || '').toLowerCase().match(/\.([a-z0-9]{2,5})$/);
  if (extMatch && EXT_MIME[extMatch[1]]) return EXT_MIME[extMatch[1]];
  const norm = normalizeAudioType(type);
  if (norm) return norm;
  return 'audio/mpeg';
}

export async function preparePlayableBlob(blob, { filename = '', allowSmall = false } = {}) {
  if (!blob || typeof blob.arrayBuffer !== 'function') {
    throw new InvalidAudioError('Missing audio data');
  }
  let buf;
  try {
    buf = await blob.arrayBuffer();
  } catch {
    throw new InvalidAudioError('Cached audio could not be read');
  }
  if (!buf || buf.byteLength === 0) {
    throw new InvalidAudioError('Audio file is empty');
  }
  const head = new Uint8Array(buf, 0, Math.min(buf.byteLength, 256));
  const mime = inferAudioMime(head, { filename, type: blob.type });
  if (!mime) {
    throw new InvalidAudioError('Response was not audio');
  }
  const minBytes = mime === 'audio/wav' ? 44 : 1024;
  if (!allowSmall && buf.byteLength < minBytes) {
    throw new InvalidAudioError('Audio file is incomplete');
  }
  return new Blob([buf], { type: mime });
}
