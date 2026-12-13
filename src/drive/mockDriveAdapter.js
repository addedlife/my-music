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

const STATE_KEY = 'dmp-mock-drive:player-state';
const EXTRA_KEY = 'dmp-mock-drive:library-extra';

export class MockDriveAdapter extends EventTarget {
  constructor({ latency = 40, real = false } = {}) {
    super();
    this.real = real; // ?demo=real: local-only fixture mode; index + audio are fetched from ./__real__/ (never shipped)
    this.kind = 'mock'; this.latency = latency; this.cache = new Map();
    this.index = { version: 1, generatedAt: '2026-01-01T00:00:00Z', tracks: mockTracks() };
  }
  isConfigured() { return true; }
  hasValidToken() { return true; }
  preload() {}
  async connect() {}
  disconnect() {}
  async getIndexMeta() { await abortableSleep(this.latency); return { id: 'mock-index', modifiedTime: '2026-01-01T00:00:00.000Z', md5Checksum: 'mock-v1' }; }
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
  async listMp3Files() {
    await abortableSleep(this.latency);
    const files = this.index.tracks.map((t) => ({ id: t.fileId, name: t.filename, size: t.size, createdTime: '2026-01-01T00:00:00Z' }));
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
