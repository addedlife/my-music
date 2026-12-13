// Minimal ID3v2 reader: finds the embedded cover (APIC) and nothing else. No dependencies.
// Supports ID3v2.2 (PIC), v2.3 and v2.4 (APIC): syncsafe/plain frame sizes, all four text encodings,
// whole-tag unsynchronisation (v2.3), per-frame unsynchronisation / data-length indicator / grouping (v2.4),
// extended headers and padding. Works on a Uint8Array so it runs in the browser, workers and Node.

const latin1 = (b, s, e) => { let r = ''; for (let i = s; i < e; i++) r += String.fromCharCode(b[i]); return r; };
const syncsafe = (b, o) => ((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f);
const isSyncsafe = (b, o) => (b[o] | b[o + 1] | b[o + 2] | b[o + 3]) < 0x80;
const u32 = (b, o) => ((b[o] * 0x1000000) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3]);

// Number of bytes (header + body + optional footer) of an ID3v2 tag, from its first 10 bytes.
export function parseHeader(b) {
  if (!b || b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return null; // "ID3"
  const version = b[3];
  if (version < 2 || version > 4 || b[4] === 0xff || !isSyncsafe(b, 6)) return null;
  const flags = b[5];
  const size = syncsafe(b, 6);
  return { version, flags, size, total: 10 + size + (version === 4 && (flags & 0x10) ? 10 : 0) };
}

export function unsync(b) {
  const out = new Uint8Array(b.length); let n = 0;
  for (let i = 0; i < b.length; i++) { out[n++] = b[i]; if (b[i] === 0xff && b[i + 1] === 0x00) i++; }
  return out.subarray(0, n);
}

function sniff(b, o) {
  if (o + 4 > b.length) return null;
  if (b[o] === 0xff && b[o + 1] === 0xd8 && b[o + 2] === 0xff) return 'image/jpeg';
  if (b[o] === 0x89 && b[o + 1] === 0x50 && b[o + 2] === 0x4e && b[o + 3] === 0x47) return 'image/png';
  if (b[o] === 0x47 && b[o + 1] === 0x49 && b[o + 2] === 0x46 && b[o + 3] === 0x38) return 'image/gif';
  if (b[o] === 0x52 && b[o + 1] === 0x49 && b[o + 2] === 0x46 && b[o + 3] === 0x46 && latin1(b, o + 8, o + 12) === 'WEBP') return 'image/webp';
  return null;
}

// Body of an APIC (v2.3/2.4) or PIC (v2.2) frame -> { mime, type, data } | null
export function parseApicBody(d, v22 = false) {
  if (!d || d.length < 8) return null;
  const enc = d[0];
  let i = 1;
  if (v22) i = 4; // 3-char image format
  else { const z = d.indexOf(0, i); if (z < 0) return null; i = z + 1; }
  const type = d[i++];
  // description, terminated per encoding (UTF-16 terminators are 2 bytes, aligned)
  if (enc === 1 || enc === 2) { while (i + 1 < d.length && !(d[i] === 0 && d[i + 1] === 0)) i += 2; i += 2; }
  else { while (i < d.length && d[i] !== 0) i++; i += 1; }
  let mime = sniff(d, i);
  if (!mime) { // sloppy writers: look for an image signature near the start of the payload
    const lim = Math.min(d.length - 4, i + 512);
    for (let k = Math.max(0, i - 8); k < lim; k++) { const m = sniff(d, k); if (m) { mime = m; i = k; break; } }
  }
  if (!mime) return null;
  return { mime, type, data: d.subarray(i) };
}

// tag = the whole tag as read from the file (at least header.total bytes, or fewer if the file is short)
export function findApic(tag) {
  const h = parseHeader(tag); if (!h) return null;
  let end = Math.min(tag.length, 10 + h.size);
  let body = tag.subarray(0, end);
  if (h.version < 4 && (h.flags & 0x80)) { // v2.2/2.3: unsynchronisation applies to the whole tag
    const u = unsync(tag.subarray(10, end)); const nb = new Uint8Array(10 + u.length); nb.set(tag.subarray(0, 10)); nb.set(u, 10); body = nb; end = nb.length;
  }
  let p = 10;
  if (h.version >= 3 && (h.flags & 0x40)) { // extended header
    p = h.version === 3 ? 10 + 4 + u32(body, 10) : 10 + syncsafe(body, 10);
  }
  const idLen = h.version === 2 ? 3 : 4, hdrLen = h.version === 2 ? 6 : 10;
  const found = [];
  while (p + hdrLen <= end) {
    if (body[p] === 0) break; // padding
    const id = latin1(body, p, p + idLen);
    let size;
    if (h.version === 2) size = (body[p + 3] << 16) | (body[p + 4] << 8) | body[p + 5];
    else if (h.version === 3) size = u32(body, p + 4);
    else size = isSyncsafe(body, p + 4) ? syncsafe(body, p + 4) : u32(body, p + 4);
    const ds = p + hdrLen, de = ds + size;
    if (size < 0 || de > end) break;
    if (id === 'APIC' || id === 'PIC') {
      let d = body.subarray(ds, de); let ok = true;
      if (h.version === 3) { const f = body[p + 9]; if (f & 0xc0) ok = false; if (f & 0x20) d = d.subarray(1); }
      else if (h.version === 4) {
        const f = body[p + 9];
        if (f & 0x0c) ok = false; // compressed / encrypted
        if (f & 0x40) d = d.subarray(1); // grouping byte
        if (f & 0x01) d = d.subarray(4); // data length indicator
        if ((f & 0x02) || (h.flags & 0x80)) d = unsync(d);
      }
      if (ok) { const pic = parseApicBody(d, h.version === 2); if (pic) found.push(pic); }
    }
    p = de;
  }
  if (!found.length) return null;
  return found.find((x) => x.type === 3) || found.find((x) => x.type === 0) || found[0];
}

function concat(a, b) { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; }

// read(start, endInclusive) -> Promise<Uint8Array> (may return fewer bytes near the end of the file).
// Reads the tag header, then exactly the rest of the tag. The first read is a bit larger than 10 bytes so
// that a typical tag (lyrics + one cover) arrives in a single request.
export async function extractArt(read, { firstChunk = 131072, maxTag = 8 * 1024 * 1024 } = {}) {
  const head = await read(0, firstChunk - 1);
  const h = parseHeader(head); if (!h || h.total > maxTag) return null;
  let tag = head;
  if (head.length < h.total && head.length >= firstChunk) tag = concat(head, await read(head.length, h.total - 1));
  return findApic(tag.subarray(0, Math.min(tag.length, h.total)));
}

export const readFromBytes = (bytes) => async (s, e) => bytes.subarray(s, e + 1);
export const readFromBlob = (blob) => async (s, e) => new Uint8Array(await blob.slice(s, e + 1).arrayBuffer());
