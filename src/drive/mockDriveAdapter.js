import { makeToneWav } from './wav.js';
import { abortableSleep } from './adapter.js';
import { formatDuration } from '../utils/normalize.js';

// Demo adapter (?demo=1): 30 synthetic tracks, synthetic tones. Zero real user data.
const TITLES = [
  'שִׁיר בְּדִיקָה', 'Morning Light', 'אוֹר חָדָשׁ', 'Harbor Lights', 'נִגּוּן שֶׁל שַׁבָּת', 'Golden Hour', 'מִזְמוֹר לְתוֹדָה', 'River Song',
  'הִנֵּה מַה טּוֹב', 'Quiet Strength', 'לְכָה דוֹדִי', 'Open Road', 'עוֹד יִשָּׁמַע', 'Paper Boats', 'אָנָּא בְּכֹחַ', 'Northern Sky',
  'יְדִיד נֶפֶשׁ', 'Evening Prayer', 'שָׁלוֹם עֲלֵיכֶם', 'Steady Rain', 'אַשְׁרֵי', 'City of Gold', 'מוֹדֶה אֲנִי', 'Little Lantern',
  'הַלְלוּיָהּ', 'Sunrise Waltz', 'כִּי לְעוֹלָם חַסְדּוֹ', 'Brave New Day', 'עֵץ חַיִּים', 'Homeward',
];
const MODELS = ['Model Alpha (demo)', 'Model Beta (demo)', 'Model Gamma (demo)'];
const ARCHIVES = ['2025-08', '2025-12', '2026-02'];
const STYLES = ['Upbeat pop with piano and guitar', 'Gentle acoustic ballad, strings', 'Disco celebration, funk guitar', 'Orchestral cinematic choir', 'Chassidic wedding dance', 'Folk lullaby, soft piano'];

function lyricsFor(i, title) {
  return [
    '[Verse 1]', 'שִׁיר חָדָשׁ לַבֹּקֶר', 'כָּל הָעוֹלָם שָׁר אִתָּנוּ', 'Light is rising over the hills', '',
    '[Chorus]', title, 'יַחַד נָשִׁיר בְּשִׂמְחָה', 'We sing it together, line ' + (i + 1), '',
    '[Verse 2]', 'הַלֵּב פָּתוּחַ לְאוֹר', 'Every step brings us home',
  ].join('\n');
}

export function mockTracks() {
  return TITLES.map((title, i) => {
    const durationSec = 150 + ((i * 37) % 160);
    const d = new Date(Date.UTC(2025, 7 + (i % 7), 1 + (i % 27), 10 + (i % 9), (i * 7) % 60));
    const pad = (n) => String(n).padStart(2, '0');
    return {
      fileId: 'demo-' + String(i + 1).padStart(3, '0'),
      songId: 'demo-song-' + (i + 1),
      title,
      created: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) + ' ' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()),
      durationSec, durationText: formatDuration(durationSec),
      model: MODELS[i % MODELS.length], style: STYLES[i % STYLES.length],
      lyrics: lyricsFor(i, title), instrumental: false,
      archive: ARCHIVES[i % ARCHIVES.length], filename: 'demo_' + (i + 1) + '.mp3', size: 3000000 + i * 91000,
    };
  });
}

// ---- demo cover art: tiny generated test images (plain gradients + shapes, no personal content) embedded as real ID3 APIC tags ----
const COVER_HUES = [[14, 40], [200, 262], [140, 96]];
const coverTagCache = new Map();
function syncsafe4(n) { return [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]; }
async function makeCoverPng(c) {
  const [h1, h2] = COVER_HUES[c];
  const cv = new OffscreenCanvas(240, 240); const g = cv.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 240, 240); grad.addColorStop(0, 'hsl(' + h1 + ' 80% 58%)'); grad.addColorStop(1, 'hsl(' + h2 + ' 70% 32%)');
  g.fillStyle = grad; g.fillRect(0, 0, 240, 240);
  g.fillStyle = 'rgba(255,255,255,.22)'; g.beginPath(); g.arc(150 - c * 20, 90 + c * 15, 70, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(0, 170 + c * 10, 240, 24);
  return new Uint8Array(await (await cv.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
// An ID3 tag (v2.3 for covers 0-1, v2.4 for cover 2 so both paths run) holding a title frame and the APIC. Cached per cover.
async function coverTag(c) {
  if (!coverTagCache.has(c)) coverTagCache.set(c, (async () => {
    const png = await makeCoverPng(c); const v4 = c === 2;
    const enc = (s) => [...s].map((ch) => ch.charCodeAt(0));
    const apicBody = [0, ...enc('image/png'), 0, 3, ...enc('Cover'), 0, ...png];
    const titleBody = [0, ...enc('Demo')];
    const frame = (id, body) => [...enc(id), ...(v4 ? syncsafe4(body.length) : [(body.length >>> 24) & 255, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255]), 0, 0, ...body];
    const frames = [...frame('TIT2', titleBody), ...frame('APIC', apicBody), ...new Array(512).fill(0)];
    return new Uint8Array([...enc('ID3'), v4 ? 4 : 3, 0, 0, ...syncsafe4(frames.length), ...frames]);
  })());
  return coverTagCache.get(c);
}
// demo-001..: covers 0,1,2 repeat across tracks; every fourth track has none (so the fallback tile is exercised)
export const demoCoverIndex = (fileId) => { const n = (parseInt(String(fileId).replace(/\D/g, ''), 10) || 1) - 1; return n % 4 === 3 ? -1 : n % 4; };

const STATE_KEY = 'dmp-mock-drive:player-state';
const EXTRA_KEY = 'dmp-mock-drive:library-extra';

export class MockDriveAdapter extends EventTarget {
  constructor({ latency = 40, real = false } = {}) {
    super();
    this.real = real; // ?demo=real: local-only fixture mode; index + audio are fetched from ./__real__/ (never shipped)
    this.kind = 'mock'; this.latency = latency; this.cache = new Map();
    this.index = { version: 1, generatedAt: '2026-01-01T00:00:00Z', tracks: mockTracks() };
    this.version = 1; this.modified = new Map(); this.rev = new Map(); this.coverOverride = new Map();
  }
  // test hook: pretend the file was replaced in place on Drive (same fileId, new size + modifiedTime) and the index was regenerated
  bumpFile(fileId) {
    const t = this.index.tracks.find((x) => x.fileId === fileId); if (!t) return;
    t.size += 777; this.version++; this.modified.set(fileId, '2026-02-0' + (1 + (this.version % 9)) + 'T00:00:00.000Z');
  }
  // test hook: the file's BYTES changed on Drive but not its size (e.g. only the embedded cover was swapped): new md5 + modifiedTime, new cover, index untouched
  replaceContent(fileId, { cover }) {
    const n = (this.rev.get(fileId) || 0) + 1; this.rev.set(fileId, n); this.modified.set(fileId, '2026-03-0' + (1 + (n % 9)) + 'T10:00:00.000Z');
    if (cover !== undefined) this.coverOverride.set(fileId, cover);
  }
  isConfigured() { return true; }
  hasValidToken() { return true; }
  preload() {}
  async connect() {}
  disconnect() {}
  async getIndexMeta() { await abortableSleep(this.latency); return { id: 'mock-index', modifiedTime: '2026-01-01T00:00:00.000Z', md5Checksum: 'mock-v' + this.version }; }
  async downloadJson() {
    await abortableSleep(this.latency);
    if (this.real) { const r = await fetch('./__real__/index.json'); if (!r.ok) throw new Error('fixture index missing'); this.index = await r.json(); }
    return JSON.parse(JSON.stringify(this.index));
  }
  async fetchAudio(fileId, signal) {
    await abortableSleep(this.latency, signal);
    if (this.real) {
      const t = this.index.tracks.find((x) => x.fileId === fileId);
      const r = await fetch('./__real__/audio/' + encodeURIComponent(t ? t.filename : fileId), { signal });
      if (!r.ok) throw new Error('Could not load song (' + r.status + ')');
      return r.blob();
    }
    if (!this.cache.has(fileId)) {
      const n = parseInt(String(fileId).replace(/\D/g, ''), 10) || 1;
      this.cache.set(fileId, makeToneWav({ seconds: 1.5, freq: 330 + (n % 12) * 22 }));
    }
    return this.cache.get(fileId);
  }
  // Range read of the demo "file" (an ID3 tag with the cover, or no tag at all for tracks without art)
  async fetchRange(fileId, start, end) {
    await abortableSleep(this.latency);
    this.rangeCalls = (this.rangeCalls || 0) + 1;
    if (this.real) return new Uint8Array(0);
    const c = this.coverOverride.has(fileId) ? this.coverOverride.get(fileId) : demoCoverIndex(fileId);
    const bytes = c < 0 ? makeToneWav({ seconds: 0.01 }) : await coverTag(c);
    if (bytes instanceof Blob) return new Uint8Array(await bytes.arrayBuffer()).slice(start, end + 1);
    return bytes.slice(start, end + 1);
  }
  async listMp3Files() {
    await abortableSleep(this.latency);
    const files = this.index.tracks.map((t) => ({ id: t.fileId, name: t.filename, size: t.size, md5Checksum: 'm' + (this.rev.get(t.fileId) || 0) + '-' + t.size, createdTime: '2026-01-01T00:00:00Z', modifiedTime: this.modified.get(t.fileId) || '2026-01-01T00:00:00Z' }));
    files.push({ id: 'demo-new-001', name: '17_01 - Fresh Upload.mp3', size: 4100000, createdTime: '2026-03-01T12:00:00Z' });
    files.push({ id: 'demo-new-002', name: '17_02 - נִגּוּן חָדָשׁ.mp3', size: 3900000, createdTime: '2026-03-02T12:00:00Z' });
    return files;
  }
  async getStateMeta() {
    const raw = localStorage.getItem(STATE_KEY);
    if (!raw) return null;
    return { id: 'mock-state', modifiedTime: JSON.parse(raw).modifiedTime };
  }
  async readState() { await abortableSleep(this.latency); return JSON.parse(localStorage.getItem(STATE_KEY)).state; }
  async getExtraMeta() { const raw = localStorage.getItem(EXTRA_KEY); return raw ? { id: 'mock-extra', modifiedTime: JSON.parse(raw).modifiedTime } : null; }
  async readExtra() { await abortableSleep(this.latency); return JSON.parse(localStorage.getItem(EXTRA_KEY)).data; }
  async writeExtra(data) {
    await abortableSleep(this.latency);
    const modifiedTime = new Date().toISOString();
    localStorage.setItem(EXTRA_KEY, JSON.stringify({ modifiedTime, data }));
    return { id: 'mock-extra', modifiedTime };
  }
  async writeState(state) {
    await abortableSleep(this.latency);
    const modifiedTime = new Date().toISOString();
    localStorage.setItem(STATE_KEY, JSON.stringify({ modifiedTime, state }));
    return { id: 'mock-state', modifiedTime };
  }
}
