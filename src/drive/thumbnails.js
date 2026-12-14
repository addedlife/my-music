// Drive thumbnails: puts each song's embedded cover on its Drive file as contentHints.thumbnail, so Drive
// shows the cover in its own views. Metadata only: the MP3 itself is never rewritten and keeps its id.
// Each finished file remembers the cover's hash in appProperties. A marked file counts as done without
// reading its cover again. A changed cover is noticed through Drive file changes (recheck) and redone.
// Songs with no cover or a failed write are remembered on the device and skipped until forced or retried.
import * as idb from '../storage/idb.js';
import { squareJpeg } from '../art/image.js';

export const THUMB_PROP = 'mmThumb';
export const THUMB_MEMORY_KEY = 'dmp:thumbSkips'; // fileId -> { reason, at } for songs skipped or failed
const MAX_BYTES = 2 * 1024 * 1024;       // Drive's limit for a custom thumbnail
const OK_MIME = ['image/jpeg', 'image/png', 'image/gif'];

export function toUrlSafeBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_');
}

// The cover as Drive accepts it: JPEG, PNG or GIF under 2 MB. Anything else is re-encoded as a JPEG.
export async function thumbnailPayload(blob) {
  let mime = blob.type || 'image/jpeg'; let out = blob;
  if (!OK_MIME.includes(mime) || blob.size > MAX_BYTES) {
    for (const px of [512, 320, 200]) { out = await squareJpeg(blob, px, 0.86); mime = 'image/jpeg'; if (out.size <= MAX_BYTES) break; }
  }
  if (out.size > MAX_BYTES) return null;
  return { mimeType: mime, image: toUrlSafeBase64(new Uint8Array(await out.arrayBuffer())) };
}

export class DriveThumbnails extends EventTarget {
  // art: ArtManager (cover hash per track + cached cover bytes). tracks(): library tracks.
  constructor({ adapter, art, tracks, gapMs = 350, storage } = {}) {
    super();
    this.adapter = adapter; this.art = art; this.tracks = tracks; this.gapMs = gapMs;
    this.storage = storage || null; // defaults to localStorage; injectable for tests
    this.state = 'idle';   // idle | running | done | needs-access | signed-out | offline | error | unsupported
    this.message = '';
    this.done = 0; this.total = 0; this.failed = 0; this.skipped = 0;
    this.running = null; this.again = false; this.againManual = false; this.force = new Set();
  }
  supported() { return !!(this.adapter && this.adapter.listThumbState && this.adapter.setThumbnail); }
  allowed() { return !this.adapter.hasEditAccess || this.adapter.hasEditAccess(); }
  snapshot() { return { state: this.state, message: this.message, done: this.done, total: this.total, failed: this.failed, skipped: this.skipped }; }
  set(state, message = '') { this.state = state; this.message = message; this.dispatchEvent(new Event('progress')); }

  // Songs with no cover, an unusable cover, or a failed write are remembered on this device,
  // so later passes skip them instead of reading every cover again. A forced recheck (the file
  // changed) or, for failures, the manual button is what makes the app look again.
  memory() {
    try {
      const raw = (this.storage || globalThis.localStorage).getItem(THUMB_MEMORY_KEY);
      const obj = raw ? JSON.parse(raw) : {};
      return obj && typeof obj === 'object' ? obj : {};
    } catch { return {}; }
  }
  saveMemory(mem) { try { (this.storage || globalThis.localStorage).setItem(THUMB_MEMORY_KEY, JSON.stringify(mem)); } catch {} }
  remember(mem, fileId, reason) { mem[fileId] = { reason, at: Date.now() }; this.saveMemory(mem); }
  forget(mem, fileId) { if (mem[fileId]) { delete mem[fileId]; this.saveMemory(mem); } }

  // Ask for another pass (after sync, after a cover changed). When everything is already done
  // this is only the cheap Drive listing check, and the finished state stays finished.
  schedule(delay = 1500) { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), delay); }
  // A song whose file was rewritten (edit) or replaced: look at it again even if its marker looks current.
  recheck(ids) { for (const id of ids) this.force.add(id); this.schedule(800); }

  run({ manual = false } = {}) {
    if (!this.supported()) { this.set('unsupported'); return Promise.resolve('unsupported'); }
    if (this.running) { this.again = true; this.againManual = this.againManual || manual; return this.running; }
    const p = this.pass({ manual }).catch((e) => { this.set('error', (e && e.message) || 'Could not set Drive thumbnails'); return 'error'; });
    this.running = p;
    p.finally(() => {
      if (this.running === p) this.running = null;
      if (this.again) { const m = this.againManual; this.again = false; this.againManual = false; clearTimeout(this.timer); this.timer = setTimeout(() => this.run({ manual: m }), 1000); }
    });
    return p;
  }

  async coverBlob(track) {
    let hash = this.art.hashFor(track);
    let blob = hash ? await idb.artFullGet(hash).catch(() => null) : null;
    if (!blob) { const r = await this.art.coverOf(track); if (!r) return null; hash = r.hash; blob = r.blob; }
    return blob ? { hash, blob } : null;
  }

  async pass({ manual = false } = {}) {
    const ad = this.adapter;
    const blocked = (state, message) => {
      // A finished job stays finished: a background check that cannot run changes nothing on screen.
      if (!manual && this.state === 'done' && !this.force.size) return 'done';
      this.set(state, message); return state;
    };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return blocked('offline', 'Drive thumbnails continue when you are back online.');
    if (!ad.hasValidToken()) return blocked('signed-out', 'Sign in to Google Drive to set thumbnails.');
    if (!this.allowed()) return blocked('needs-access', 'Allow editing so the app can put covers on your Drive files.');
    const mem = this.memory();
    if (manual) { // the button retries failures; no-cover songs stay remembered until their file changes
      let cleared = false;
      for (const [id, e] of Object.entries(mem)) if (e && e.reason === 'failed') { delete mem[id]; cleared = true; }
      if (cleared) this.saveMemory(mem);
    }
    const remote = await ad.listThumbState();
    const byId = new Map(remote.map((f) => [f.id, f]));
    const list = this.tracks().filter((t) => byId.has(t.fileId));
    this.total = list.length; this.done = 0; this.failed = 0; this.skipped = 0;
    const todo = [];
    for (const t of list) {
      const f = byId.get(t.fileId);
      const mark = (f.appProperties && f.appProperties[THUMB_PROP]) || '';
      const forced = this.force.has(t.fileId);
      // Marked on Drive means done, even when this device has not read the cover since a reload.
      // A changed cover is caught by recheck/changedIds, which force the song back into todo.
      if (!forced && mark) { this.done++; this.forget(mem, t.fileId); }
      else if (!forced && mem[t.fileId]) { if (mem[t.fileId].reason === 'failed') this.failed++; else this.skipped++; }
      else todo.push({ t, mark });
    }
    if (!todo.length) { this.set('done', this.doneNote()); return 'done'; }
    this.set('running');
    let fails = 0;
    for (const { t, mark } of todo) {
      this.force.delete(t.fileId);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.set('offline', 'Drive thumbnails continue when you are back online.'); return 'offline'; }
      try {
        const cover = await this.coverBlob(t);
        if (!cover) { this.skipped++; this.remember(mem, t.fileId, 'no-cover'); this.dispatchEvent(new Event('progress')); continue; }
        if (mark === cover.hash) { this.done++; this.forget(mem, t.fileId); this.dispatchEvent(new Event('progress')); continue; }
        const payload = await thumbnailPayload(cover.blob);
        if (!payload) { this.skipped++; this.remember(mem, t.fileId, 'unusable-cover'); this.dispatchEvent(new Event('progress')); continue; }
        await this.withRetry(() => ad.setThumbnail(t.fileId, { ...payload, hash: cover.hash }));
        this.done++; fails = 0; this.forget(mem, t.fileId);
      } catch (e) {
        if (e && e.name === 'EditAccessError') { this.set('needs-access', 'Allow editing so the app can put covers on your Drive files.'); return 'needs-access'; }
        if (e && e.name === 'AuthRequiredError') { this.set('signed-out', 'Sign in to Google Drive to set thumbnails.'); return 'signed-out'; }
        this.failed++; fails++; this.remember(mem, t.fileId, 'failed');
        if (fails >= 5) { this.set('error', 'Drive kept refusing. Tap Set Drive thumbnails now to try again.'); return 'error'; }
      }
      this.dispatchEvent(new Event('progress'));
      await new Promise((r) => setTimeout(r, this.gapMs));   // a few files per second, never a burst
    }
    // Finished, failures included: they are remembered, not retried on a timer. The button retries them.
    this.set('done', this.doneNote());
    return this.state;
  }

  doneNote() {
    const parts = [];
    if (this.skipped) parts.push(this.skipped + ' skipped (no usable cover).');
    if (this.failed) parts.push(this.failed + ' failed. Tap Set Drive thumbnails now to retry ' + (this.failed === 1 ? 'it.' : 'them.'));
    return parts.join(' ');
  }

  async withRetry(fn, tries = 4) {
    for (let i = 0; ; i++) {
      try { return await fn(); }
      catch (e) {
        const retryable = e && (e.status === 429 || e.status >= 500 || e.name === 'TypeError');
        if (!retryable || i >= tries) throw e;
        await new Promise((r) => setTimeout(r, Math.min(16000, 800 * 2 ** i) * (0.75 + Math.random() * 0.5)));
      }
    }
  }
}
