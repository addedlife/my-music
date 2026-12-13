// ID3v2 tag editor for in-app song edits. No dependencies; runs in the browser and in Node.
// Reads v2.3/v2.4 tags into raw frames, replaces only the frames being edited, and writes the
// tag back in the SAME major version, keeping every other frame (APIC cover, TXXX, COMM, TDRC...)
// byte-for-byte. The audio after the tag is never touched.

export class NotMp3Error extends Error { constructor(m) { super(m || 'This file is not an MP3'); this.name = 'NotMp3Error'; } }

const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const u32 = (b, o) => (b[o] * 0x1000000) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const putSyncsafe = (n) => [(n >>> 21) & 0x7f, (n >>> 14) & 0x7f, (n >>> 7) & 0x7f, n & 0x7f];
const putU32 = (n) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const latin1 = (b, s = 0, e = b.length) => { let r = ''; for (let i = s; i < e; i++) r += String.fromCharCode(b[i]); return r; };

function deUnsync(b) {
  const out = new Uint8Array(b.length); let n = 0;
  for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0x00) i++; }
  return out.subarray(0, n);
}

// -> { version, revision, frames: [{ id, flags: [a,b], data }], audioOffset } or null when there is no ID3v2 tag
export function parseTag(bytes) {
  const b = bytes;
  if (!b || b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null;
  const version = b[3], revision = b[4], flags = b[5];
  if (version < 2 || version > 4) return null;
  const size = syncsafe(b, 6);
  const audioOffset = 10 + size + (version === 4 && (flags & 0x10) ? 10 : 0);
  if (version === 2) throw new Error('ID3v2.2 tags are not supported for editing');
  if (10 + size > b.length) throw new Error('The song file looks cut off');
  let body = b.subarray(10, 10 + size);
  if (version === 3 && (flags & 0x80)) body = deUnsync(body);
  let p = 0;
  if (flags & 0x40) p = version === 3 ? 4 + u32(body, 0) : syncsafe(body, 0);
  const frames = [];
  while (p + 10 <= body.length) {
    const id = latin1(body, p, p + 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break; // padding or junk
    let fsize = version === 4 ? syncsafe(body, p + 4) : u32(body, p + 4);
    if (version === 4 && p + 10 + fsize < body.length) { // iTunes-style non-syncsafe v2.4 sizes
      const alt = u32(body, p + 4); const nextId = latin1(body, p + 10 + fsize, p + 14 + fsize);
      if (!/^[A-Z0-9]{4}$/.test(nextId) && body[p + 10 + fsize] !== 0 && p + 10 + alt <= body.length) fsize = alt;
    }
    if (p + 10 + fsize > body.length) break;
    frames.push({ id, flags: [body[p + 8], body[p + 9]], data: body.slice(p + 10, p + 10 + fsize) });
    p += 10 + fsize;
  }
  return { version, revision, frames, audioOffset };
}

function findAudioStart(b, from) {
  const lim = Math.min(b.length - 1, from + 8192);
  for (let i = from; i < lim; i++) if (b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0) return i;
  return -1;
}
export function looksLikeMp3(bytes) {
  const t = parseTag(bytes);
  return findAudioStart(bytes, t ? t.audioOffset : 0) >= 0;
}

// ---------- text ----------
function decodeText(enc, b) {
  if (enc === 0) return latin1(b);
  if (enc === 3) return new TextDecoder('utf-8').decode(b);
  let le = enc === 1, s = 0;
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) { le = true; s = 2; }
  else if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) { le = false; s = 2; }
  let r = '';
  for (let i = s; i + 1 < b.length; i += 2) r += String.fromCharCode(le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
  return r;
}
function termIndex(b, start, enc) {
  if (enc === 1 || enc === 2) { for (let i = start; i + 1 < b.length; i += 2) if (b[i] === 0 && b[i + 1] === 0) return i; return b.length; }
  const i = b.indexOf(0, start); return i < 0 ? b.length : i;
}
const termLen = (enc) => (enc === 1 || enc === 2 ? 2 : 1);
const clean = (s) => s.replace(/\u0000+$/g, '').replace(/^\uFEFF/, '').split('\u0000').filter(Boolean).join(' / ');

function encodeString(str, enc) {
  if (enc === 3) return Array.from(new TextEncoder().encode(str));
  if (enc === 0) return Array.from(str, (c) => c.charCodeAt(0) & 0xff);
  const out = [0xff, 0xfe];
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); out.push(c & 0xff, c >> 8); }
  return out;
}
const pickEnc = (version, str) => (version === 4 ? 3 : (/^[\x00-\x7f]*$/.test(str) ? 0 : 1));
const textFrame = (version, s) => { const e = pickEnc(version, s); return new Uint8Array([e, ...encodeString(s, e)]); };
const txxxFrame = (version, desc, val) => { const e = pickEnc(version, desc + val); return new Uint8Array([e, ...encodeString(desc, e), ...(termLen(e) === 2 ? [0, 0] : [0]), ...encodeString(val, e)]); };
const usltFrame = (version, lang, desc, text) => { const e = pickEnc(version, desc + text); return new Uint8Array([e, ...Array.from((lang + '   ').slice(0, 3), (c) => c.charCodeAt(0)), ...encodeString(desc, e), ...(termLen(e) === 2 ? [0, 0] : [0]), ...encodeString(text, e)]); };

export function readTxxx(d) { const e = d[0]; const z = termIndex(d, 1, e); return { desc: clean(decodeText(e, d.subarray(1, z))), value: clean(decodeText(e, d.subarray(z + termLen(e)))) }; }
function readLangText(d) { const e = d[0]; const lang = latin1(d, 1, 4); const z = termIndex(d, 4, e); return { lang, desc: clean(decodeText(e, d.subarray(4, z))), text: decodeText(e, d.subarray(z + termLen(e))).replace(/\u0000+$/g, '') }; }

// Friendly view of a tag (for tests and for reading Drive's current values).
export function readTags(bytes) {
  const t = parseTag(bytes);
  const out = { version: t ? t.version : 0, title: '', artist: '', albumArtist: '', album: '', genre: '', year: '', lyrics: '', comment: '', txxx: {}, cover: null, frameIds: [] };
  if (!t) return out;
  for (const f of t.frames) {
    out.frameIds.push(f.id);
    if (f.flags[1] & 0xc0 || (t.version === 4 && f.flags[1] & 0x0e)) continue; // compressed/encrypted/unsynced: keep raw, don't decode
    const d = f.data;
    const txt = () => clean(decodeText(d[0], d.subarray(1)));
    switch (f.id) {
      case 'TIT2': out.title = txt(); break;
      case 'TPE1': out.artist = txt(); break;
      case 'TPE2': out.albumArtist = txt(); break;
      case 'TALB': out.album = txt(); break;
      case 'TCON': out.genre = txt(); break;
      case 'TDRC': case 'TYER': out.year = txt(); break;
      case 'TXXX': { const x = readTxxx(d); out.txxx[x.desc] = x.value; break; }
      case 'USLT': if (!out.lyrics) out.lyrics = readLangText(d).text; break;
      case 'COMM': if (!out.comment) out.comment = readLangText(d).text; break;
      case 'APIC': if (!out.cover) out.cover = { size: d.length }; break;
    }
  }
  return out;
}

/**
 * Rewrite the tag. edits = { text: { TIT2: 'New', TPE1: ... }, txxx: { Style: '...', Instrumental: 'Yes' }, lyrics: '...' }
 * A value of '' removes that frame; undefined leaves it alone. Every other frame is kept as-is.
 * Returns a new Uint8Array (tag + untouched audio).
 */
export function writeTag(bytes, edits = {}) {
  const tag = parseTag(bytes);
  const audioOffset = tag ? tag.audioOffset : 0;
  if (findAudioStart(bytes, audioOffset) < 0) throw new NotMp3Error();
  const version = tag ? tag.version : 3;
  const frames = tag ? tag.frames.map((f) => ({ ...f })) : [];
  const replace = (match, data) => {
    const i = frames.findIndex(match);
    const rest = frames.filter((f, k) => k !== i && !match(f));
    if (data === null) { frames.length = 0; frames.push(...rest); return; }
    const nf = { id: null, flags: [0, 0], data };
    if (i < 0) { frames.length = 0; frames.push(...rest, nf); return nf; }
    const out = []; let placed = false;
    for (let k = 0; k < frames.length; k++) {
      if (k === i) { out.push(nf); placed = true; } else if (!match(frames[k])) out.push(frames[k]);
    }
    if (!placed) out.push(nf);
    frames.length = 0; frames.push(...out); return nf;
  };
  for (const [id, val] of Object.entries(edits.text || {})) {
    if (val === undefined) continue;
    if (!/^T[A-Z0-9]{3}$/.test(id) || id === 'TXXX') throw new Error('Bad text frame ' + id);
    const nf = replace((f) => f.id === id, val === '' ? null : textFrame(version, String(val)));
    if (nf) nf.id = id;
  }
  for (const [desc, val] of Object.entries(edits.txxx || {})) {
    if (val === undefined) continue;
    const nf = replace((f) => f.id === 'TXXX' && !(f.flags[1] & 0xce) && readTxxx(f.data).desc === desc, val === '' ? null : txxxFrame(version, desc, String(val)));
    if (nf) nf.id = 'TXXX';
  }
  if (edits.lyrics !== undefined) {
    const first = frames.find((f) => f.id === 'USLT' && !(f.flags[1] & 0xce));
    const cur = first ? readLangText(first.data) : { lang: 'eng', desc: '' };
    const nf = replace((f) => f.id === 'USLT' && !(f.flags[1] & 0xce) && (() => { const x = readLangText(f.data); return x.lang === cur.lang && x.desc === cur.desc; })(), edits.lyrics === '' ? null : usltFrame(version, cur.lang, cur.desc, String(edits.lyrics)));
    if (nf) nf.id = 'USLT';
  }
  // serialize
  const PADDING = 2048;
  let total = 0; for (const f of frames) total += 10 + f.data.length;
  const out = new Uint8Array(10 + total + PADDING + (bytes.length - audioOffset));
  out.set([0x49, 0x44, 0x33, version, 0, 0, ...putSyncsafe(total + PADDING)], 0);
  let p = 10;
  for (const f of frames) {
    out.set(Array.from(f.id, (c) => c.charCodeAt(0)), p);
    out.set(version === 4 ? putSyncsafe(f.data.length) : putU32(f.data.length), p + 4);
    out[p + 8] = f.flags[0]; out[p + 9] = f.flags[1];
    out.set(f.data, p + 10);
    p += 10 + f.data.length;
  }
  out.set(bytes.subarray(audioOffset), 10 + total + PADDING);
  return out;
}

// App-level song fields -> tag edits. old = the track as it was (to keep album artist in step with artist).
export function editsForChanges(changes, oldTags = {}) {
  const text = {}; const txxx = {}; const e = { text, txxx };
  if ('title' in changes) text.TIT2 = changes.title;
  if ('artist' in changes) { text.TPE1 = changes.artist; if (oldTags.albumArtist && oldTags.albumArtist === oldTags.artist) text.TPE2 = changes.artist; }
  if ('album' in changes) text.TALB = changes.album;
  if ('style' in changes) { text.TCON = changes.style; txxx.Style = changes.style; }
  if ('instrumental' in changes) txxx.Instrumental = changes.instrumental ? 'Yes' : 'No';
  if ('lyrics' in changes) e.lyrics = changes.lyrics;
  return e;
}
