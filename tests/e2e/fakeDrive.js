// A fake Google Drive v3 API for Playwright: the REAL GoogleDriveAdapter runs against it (token + config are injected),
// so listing, Range reads of the ID3 header, md5/modifiedTime change detection and cover rendering are all exercised end to end
// with synthetic MP3s (solid-colour PNG covers inside a realistic ~130 KB ID3 tag). Nothing here is real user data.
import { deflateSync } from 'node:zlib';

const crcTable = (() => { const t = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
export function solidPng([r, g, b], px = 48) {
  const row = Buffer.alloc(1 + px * 3); for (let x = 0; x < px; x++) { row[1 + x * 3] = r; row[2 + x * 3] = g; row[3 + x * 3] = b; }
  const raw = Buffer.concat(Array.from({ length: px }, () => row));
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(px, 0); ihdr.writeUInt32BE(px, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const syncsafe = (n) => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
const frame = (id, body) => { const h = Buffer.alloc(10); h.write(id, 0, 'latin1'); h.writeUInt32BE(body.length, 4); return Buffer.concat([h, body]); };
// An MP3: ID3v2.3 tag (title, a big lyrics frame, then the cover APIC AFTER the lyrics, zero padding) + fake audio bytes.
export function buildMp3({ color, title = 'Song', tagBytes = 134000, audioBytes = 300000 } = {}) {
  const frames = [frame('TIT2', Buffer.concat([Buffer.from([0]), Buffer.from(title)])), frame('USLT', Buffer.concat([Buffer.from([0, 101, 110, 103, 0]), Buffer.alloc(60000, 97)]))];
  if (color) frames.push(frame('APIC', Buffer.concat([Buffer.from([0]), Buffer.from('image/png'), Buffer.from([0, 3]), Buffer.from('Cover'), Buffer.from([0]), solidPng(color)])));
  const body = Buffer.concat(frames); const pad = Math.max(0, tagBytes - body.length);
  const tag = Buffer.concat([Buffer.from('ID3'), Buffer.from([3, 0, 0]), syncsafe(body.length + pad), body, Buffer.alloc(pad)]);
  const audio = Buffer.alloc(audioBytes, 0x55); audio[0] = 0xff; audio[1] = 0xfb;
  return Buffer.concat([tag, audio]);
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization,range,content-type', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'access-control-expose-headers': 'content-range,content-length,accept-ranges' };
const json = (route, obj) => route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(obj) });

export class FakeDrive {
  constructor() { this.files = new Map(); this.ranges = []; this.fullDownloads = []; this.listCalls = 0; this.indexTracks = []; this.indexMod = '2026-12-13T19:54:00.000Z'; this.indexRev = 1; this.extra = null; this.extraMod = '2026-12-13T19:54:00.000Z'; this.downloadDelayMs = 0; this.requireToken = ''; this.drive401Once = false; this._drive401Used = false; }
  // add (or replace in place, same id) an MP3
  put(id, name, bytes, extra = {}) { const prev = this.files.get(id); const rev = prev ? prev.rev + 1 : 0; this.files.set(id, { id, name, bytes, rev, createdTime: extra.createdTime || (prev && prev.createdTime) || '2026-12-13T19:00:00.000Z', modifiedTime: extra.modifiedTime || ('2026-12-13T19:3' + rev + ':00.000Z'), md5Checksum: 'md5-' + id + '-' + rev }); }
  setExtra(data, modifiedTime) { this.extra = data; this.extraMod = modifiedTime || new Date().toISOString(); }
  indexJson() { return { version: 1, generatedAt: this.indexMod, count: this.indexTracks.length, tracks: this.indexTracks }; }
  addToIndex(id, title, size, n) { this.indexTracks.push({ fileId: id, songId: 's-' + id, title, created: '2026-12-13 10:0' + n, durationSec: 200, durationText: '3:20', model: 'Test', style: 'test style', lyrics: 'la la', instrumental: false, archive: 'Test Archive', filename: id + '.mp3', size }); }
  async install(page, opts = {}) {
    await page.route('https://accounts.google.com/**', (r) => r.abort());
    await page.route('https://www.googleapis.com/**', async (route) => {
      const req = route.request(); const url = new URL(req.url());
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      const auth = String(req.headers()['authorization'] || '');
      if (this.drive401Once && !this._drive401Used) { this._drive401Used = true; return route.fulfill({ status: 401, headers: CORS, body: 'expired' }); }
      if (this.requireToken && auth !== 'Bearer ' + this.requireToken) return route.fulfill({ status: 401, headers: CORS, body: 'unauthorized' });
      const m = /\/files\/([^/?]+)$/.exec(url.pathname);
      if (req.method() !== 'GET') return json(route, { id: 'app-file', modifiedTime: '2026-12-13T20:00:00.000Z' });
      if (!m) { // list
        this.listCalls++; const q = url.searchParams.get('q') || '';
        if (q.includes("name = 'MP3s'")) return json(route, { files: [{ id: 'mp3dir', name: 'MP3s' }] });
        if (q.includes('library-index.json')) return json(route, { files: [{ id: 'idx', name: 'library-index.json', modifiedTime: this.indexMod, md5Checksum: 'idx-' + this.indexRev }] });
        if (q.includes("audio/")) return json(route, { files: [...this.files.values()].map((f) => ({ id: f.id, name: f.name, size: String(f.bytes.length), createdTime: f.createdTime, modifiedTime: f.modifiedTime, md5Checksum: f.md5Checksum, mimeType: 'audio/mpeg' })) });
        if (q.includes('library-extra.json') && this.extra) return json(route, { files: [{ id: 'extra1', name: 'library-extra.json', modifiedTime: this.extraMod, md5Checksum: 'extra-' + this.extraMod }] });
        return json(route, { files: [] });
      }
      const id = m[1];
      if (url.searchParams.get('alt') !== 'media') {
        if (id === 'extra1') return json(route, { id, modifiedTime: this.extraMod, md5Checksum: 'extra-' + this.extraMod, trashed: false });
        return json(route, { id, modifiedTime: this.indexMod, trashed: false });
      }
      if (id === 'idx') return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(this.indexJson()) });
      if (id === 'extra1' && this.extra) return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(this.extra) });
      const f = this.files.get(id); if (!f) return route.fulfill({ status: 404, headers: CORS, body: 'nope' });
      const rg = /bytes=(\d+)-(\d+)/.exec(req.headers()['range'] || '');
      if (rg) {
        const a = Number(rg[1]); const b = Math.min(Number(rg[2]), f.bytes.length - 1); this.ranges.push({ id, a, b });
        if (a >= f.bytes.length) return route.fulfill({ status: 416, headers: CORS, body: '' });
        return route.fulfill({ status: 206, headers: { ...CORS, 'content-type': 'audio/mpeg', 'content-range': 'bytes ' + a + '-' + b + '/' + f.bytes.length }, body: f.bytes.subarray(a, b + 1) });
      }
      this.fullDownloads.push(id);
      if (this.downloadDelayMs) await new Promise((r) => setTimeout(r, this.downloadDelayMs));
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'audio/mpeg', 'content-length': String(f.bytes.length) }, body: f.bytes });
    });
    await page.addInitScript((opts) => {
      localStorage.setItem('dmp:config', JSON.stringify({ clientId: 'test.apps.googleusercontent.com', folderId: 'root1' }));
      if (!opts || opts.token !== false) sessionStorage.setItem('dmp:token', JSON.stringify({ token: (opts && opts.accessToken) || 'fake', expiry: Date.now() + 3600e3 }));
      if (opts && opts.sessionToken) localStorage.setItem('dmp:proxySession', opts.sessionToken);
    }, opts);
  }
}
