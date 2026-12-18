import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { inferAudioMime, preparePlayableBlob, InvalidAudioError } from '../../src/audio/audioBlob.js';
import { makeToneWav } from '../../src/drive/wav.js';
import { PlayerEngine } from '../../src/audio/playerEngine.js';
import { GoogleDriveAdapter } from '../../src/drive/googleDriveAdapter.js';
import { AuthRequiredError } from '../../src/drive/adapter.js';

function fakeMp3Bytes(len = 4096) {
  const b = new Uint8Array(len);
  b[0] = 0x49; b[1] = 0x44; b[2] = 0x33; // 'ID3'
  b[3] = 0x03; b[4] = 0x00;
  return b;
}

describe('audioBlob validation and MIME normalization', () => {
  it('normalizes missing, octet-stream, and audio/mp3 MIME types to audio/mpeg for MP3 data', async () => {
    const raw1 = new Blob([fakeMp3Bytes()], { type: '' });
    const raw2 = new Blob([fakeMp3Bytes()], { type: 'application/octet-stream' });
    const raw3 = new Blob([fakeMp3Bytes()], { type: 'audio/mp3' });
    const out1 = await preparePlayableBlob(raw1);
    const out2 = await preparePlayableBlob(raw2);
    const out3 = await preparePlayableBlob(raw3);
    expect(out1.type).toBe('audio/mpeg');
    expect(out2.type).toBe('audio/mpeg');
    expect(out3.type).toBe('audio/mpeg');
    expect(out1).not.toBe(raw1); // fresh in-memory Blob
  });

  it('detects raw MP3 frame sync, WAV, M4A, OGG, and FLAC magic bytes', () => {
    expect(inferAudioMime(new Uint8Array([0xFF, 0xFB, 0x90, 0x00]))).toBe('audio/mpeg');
    expect(inferAudioMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45]))).toBe('audio/wav');
    expect(inferAudioMime(new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]))).toBe('audio/mp4');
    expect(inferAudioMime(new Uint8Array([0x4F, 0x67, 0x67, 0x53]))).toBe('audio/ogg');
    expect(inferAudioMime(new Uint8Array([0x66, 0x4C, 0x61, 0x43]))).toBe('audio/flac');
  });

  it('accepts valid synthetic WAV tones', async () => {
    const wav = makeToneWav({ seconds: 0.05, volume: 0 });
    const out = await preparePlayableBlob(wav);
    expect(out.type).toBe('audio/wav');
    expect(out.size).toBe(wav.size);
  });

  it('rejects empty, tiny, HTML, XML, JSON error, and unreadable blobs', async () => {
    await expect(preparePlayableBlob(new Blob([]))).rejects.toThrow(InvalidAudioError);
    await expect(preparePlayableBlob(new Blob([new Uint8Array(200)]))).rejects.toThrow(InvalidAudioError);
    await expect(preparePlayableBlob(new Blob(['<!DOCTYPE html><html><body>Login</body></html>'.repeat(40)], { type: 'text/html' }))).rejects.toThrow(InvalidAudioError);
    await expect(preparePlayableBlob(new Blob(['   {"error": {"code": 403, "message": "Forbidden"}}' + ' '.repeat(1200)], { type: 'application/json' }))).rejects.toThrow(InvalidAudioError);
    await expect(preparePlayableBlob(new Blob(['<?xml version="1.0"?><Error/>' + ' '.repeat(1200)]))).rejects.toThrow(InvalidAudioError);
    const brokenIdbBlob = { type: 'audio/mpeg', arrayBuffer: () => Promise.reject(new Error('UnknownError: blob handle lost')) };
    await expect(preparePlayableBlob(brokenIdbBlob)).rejects.toThrow(InvalidAudioError);
  });
});

// Minimal DOM harness for PlayerEngine unit tests in Node
function installMockDom() {
  class FakeAudio extends EventTarget {
    constructor() {
      super();
      this.id = ''; this.preload = ''; this._src = ''; this.paused = true; this.ended = false;
      this.currentTime = 0; this.duration = NaN; this.playbackRate = 1; this.defaultPlaybackRate = 1;
      this.error = null; this.attrs = {};
      this.playCalls = 0;
    }
    get src() { return this._src; }
    set src(v) { this._src = v; this.error = null; }
    setAttribute(k, v) { this.attrs[k] = v; }
    removeAttribute(k) { if (k === 'src') { this._src = ''; this.error = null; } delete this.attrs[k]; }
    load() {}
    play() { this.playCalls++; this.paused = false; return Promise.resolve(); }
    pause() { this.paused = true; }
  }
  const listeners = [];
  const audioInstances = [];
  const fakeDoc = {
    createElement: (tag) => { const el = new FakeAudio(); audioInstances.push(el); return el; },
    body: { appendChild: () => {} },
    addEventListener: (...args) => listeners.push(args),
    removeEventListener: () => {},
  };
  const fakeWin = { addEventListener: () => {} };
  let urlSeq = 0;
  const createdUrls = [];
  const revokedUrls = [];
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  globalThis.document = fakeDoc;
  globalThis.window = fakeWin;
  URL.createObjectURL = (blob) => { const u = 'blob:mock-' + (++urlSeq); createdUrls.push({ url: u, blob }); return u; };
  URL.revokeObjectURL = (u) => { revokedUrls.push(u); };
  return {
    audioInstances, createdUrls, revokedUrls,
    restore() {
      globalThis.document = origDoc;
      globalThis.window = origWin;
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    },
  };
}

describe('PlayerEngine playback recovery and iOS safeguards', () => {
  let dom;
  beforeEach(() => { dom = installMockDom(); });
  afterEach(() => { dom.restore(); });

  it('ignores MEDIA_ERR_ABORTED (code 1) without erroring or retrying', async () => {
    const errors = [];
    const resolveBlob = vi.fn(async () => new Blob([fakeMp3Bytes()], { type: 'audio/mpeg' }));
    const eng = new PlayerEngine({
      getTrack: (id) => ({ fileId: id, title: 'Song ' + id, durationSec: 120 }),
      resolveBlob,
      artworkUrl: () => '',
      onError: (m) => errors.push(m),
    });
    eng.prefetchDelayMs = 600000;
    eng.playList(['a']);
    await Promise.resolve(); await Promise.resolve();
    const audio = dom.audioInstances[0];
    audio.error = { code: 1 };
    audio.dispatchEvent(new Event('error'));
    await Promise.resolve();
    expect(errors).toEqual([]);
    expect(resolveBlob).toHaveBeenCalledTimes(1);
    clearTimeout(eng.prefetchTimer);
  });

  it('automatically retries with fresh=true on MEDIA_ERR_SRC_NOT_SUPPORTED (code 4) and recovers silently', async () => {
    const errors = [];
    const resolveBlob = vi.fn(async () => new Blob([fakeMp3Bytes()], { type: 'audio/mpeg' }));
    const eng = new PlayerEngine({
      getTrack: (id) => ({ fileId: id, title: 'Song ' + id, durationSec: 120 }),
      resolveBlob,
      artworkUrl: () => '',
      onError: (m) => errors.push(m),
    });
    eng.prefetchDelayMs = 600000;
    eng.playList(['a']);
    await new Promise((r) => setTimeout(r, 10));
    const audio = dom.audioInstances[0];
    const firstUrl = eng.currentUrl;
    audio.error = { code: 4 };
    audio.dispatchEvent(new Event('error'));
    await new Promise((r) => setTimeout(r, 10));
    expect(resolveBlob).toHaveBeenCalledTimes(2);
    expect(resolveBlob.mock.calls[1][2]).toEqual({ fresh: true });
    expect(eng.currentUrl).not.toBe(firstUrl);
    expect(eng.lastError).toBe('');
    expect(errors).toEqual([]);
    clearTimeout(eng.prefetchTimer);
  });

  it('surfaces error if recovery also fails, and propagates AuthRequiredError', async () => {
    const errors = [];
    let calls = 0;
    const resolveBlob = vi.fn(async () => {
      calls++;
      if (calls === 1) return new Blob([fakeMp3Bytes()], { type: 'audio/mpeg' });
      throw new AuthRequiredError('Reconnect Google Drive');
    });
    const eng = new PlayerEngine({
      getTrack: (id) => ({ fileId: id, title: 'Song ' + id, durationSec: 120 }),
      resolveBlob,
      artworkUrl: () => '',
      onError: (m, e) => errors.push({ m, name: e && e.name }),
    });
    eng.prefetchDelayMs = 600000;
    eng.playList(['a']);
    await new Promise((r) => setTimeout(r, 10));
    const audio = dom.audioInstances[0];
    audio.error = { code: 3 };
    audio.dispatchEvent(new Event('error'));
    await new Promise((r) => setTimeout(r, 10));
    expect(errors).toEqual([{ m: 'Reconnect Google Drive', name: 'AuthRequiredError' }]);
    clearTimeout(eng.prefetchTimer);
  });

  it('refreshes stale prefetched blob URLs synchronously from the kept Blob', async () => {
    const blobB = new Blob([fakeMp3Bytes()], { type: 'audio/mpeg' });
    const resolveBlob = vi.fn(async () => blobB);
    const eng = new PlayerEngine({
      getTrack: (id) => ({ fileId: id, title: 'Song ' + id, durationSec: 120 }),
      resolveBlob,
      artworkUrl: () => '',
    });
    eng.prefetchDelayMs = 600000;
    eng.queue = ['a', 'b']; eng.baseQueue = ['a', 'b']; eng.index = 0;
    eng.prefetched = { id: 'b', blob: blobB, url: 'blob:stale-old', at: Date.now() - 120000 };
    eng.loadIndex(1, 'ended');
    expect(eng.currentUrl).not.toBe('blob:stale-old');
    expect(eng.currentUrl).toMatch(/^blob:mock-/);
    clearTimeout(eng.prefetchTimer);
  });

  it('calls protect callback and reloads on play() after a playback error', async () => {
    const protect = vi.fn();
    const resolveBlob = vi.fn(async () => new Blob([fakeMp3Bytes()], { type: 'audio/mpeg' }));
    const eng = new PlayerEngine({
      getTrack: (id) => ({ fileId: id, title: 'Song ' + id, durationSec: 120 }),
      resolveBlob,
      protect,
      artworkUrl: () => '',
    });
    eng.prefetchDelayMs = 600000;
    eng.playList(['a', 'b']);
    await new Promise((r) => setTimeout(r, 10));
    expect(protect).toHaveBeenCalledWith(['a', 'b']);
    // Simulate terminal playback error then user tapping Play
    dom.audioInstances[0].error = { code: 4 };
    eng.lastError = 'This song could not be played';
    eng.play();
    await new Promise((r) => setTimeout(r, 10));
    const aCalls = resolveBlob.mock.calls.filter((c) => c[0].fileId === 'a');
    expect(aCalls.length).toBe(2);
    expect(aCalls[1][2]).toEqual({ fresh: true });
    clearTimeout(eng.prefetchTimer);
  });
});

describe('GoogleDriveAdapter network retry and MIME normalization', () => {
  const origFetch = globalThis.fetch;
  afterEach(() => { globalThis.fetch = origFetch; });

  it('retries transient fetch TypeError (Safari Load failed) and normalizes audio MIME', async () => {
    let tries = 0;
    globalThis.fetch = vi.fn(async () => {
      tries++;
      if (tries === 1) throw new TypeError('Load failed');
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/octet-stream' },
        arrayBuffer: async () => fakeMp3Bytes(2048).buffer,
      };
    });
    const ad = new GoogleDriveAdapter({ clientId: 'c', folderId: 'f' });
    ad.token = 'tok'; ad.tokenExpiry = Date.now() + 3600_000;
    const blob = await ad.fetchAudio('file-1');
    expect(tries).toBe(2);
    expect(blob.type).toBe('audio/mpeg');
    expect(blob.size).toBe(2048);
  });
});
