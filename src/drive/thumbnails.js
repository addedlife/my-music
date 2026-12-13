// Drive thumbnails: puts each song's embedded cover on its Drive file as contentHints.thumbnail, so Drive
// shows the cover in its own views. Metadata only: the MP3 itself is never rewritten and keeps its id.
// Each finished file remembers the cover's hash in appProperties, which makes the job idempotent and resumable,
// and lets a changed cover be noticed and the thumbnail redone.
import * as idb from '../storage/idb.js';
import { squareJpeg } from '../art/image.js';

export const THUMB_PROP = 'mmThumb';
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
  constructor({ adapter, art, tracks, gapMs = 350 }) {
    super();
    this.adapter = adapter; this.art = art; this.tracks = tracks; this.gapMs = gapMs;
    this.state = 'idle';   // idle | running | done | needs-access | signed-out | offline | error | unsupported
    this.message = '';
    this.done = 0; this.total = 0; this.failed = 0; this.skipped = 0;
    this.running = null; this.again = false; this.force = new Set();
  }
  supported() { return !!(this.adapter && this.adapter.listThumbState && this.adapter.setThumbnail); }
  allowed() { return !this.adapter.hasEditAccess || this.adapter.hasEditAccess(); }
  snapshot() { return { state: this.state, message: this.message, done: this.done, total: this.total, failed: this.failed, skipped: this.skipped }; }
  set(state, message = '') { this.state = state; this.message = message; this.dispatchEvent(new Event('progress')); }

  // Ask for another pass (after sync, after a cover changed). Cheap when everything is already done.
  schedule(delay = 1500) { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), delay); }
  // A song whose file was rewritten (edit) or replaced: look at it again even if its marker looks current.
  recheck(ids) { for (const id of ids) this.force.add(id); this.schedule(800); }

  run() {
    if (!this.supported()) { this.set('unsupported'); return Promise.resolve('unsupported'); }
    if (this.running) { this.again = true; return this.running; }
    const p = this.pass().catch((e) => { this.set('error', (e && e.message) || 'Could not set Drive thumbnails'); return 'error'; });
    this.running = p;
    p.finally(() => { if (this.running === p) this.running = null; if (this.again) { this.again = false; this.schedule(1000); } });
    return p;
  }

  async coverBlob(track) {
    let hash = this.art.hashFor(track);
    let blob = hash ? await idb.artFullGet(hash).catch(() => null) : null;
    if (!blob) { const r = await this.art.coverOf(track); if (!r) return null; hash = r.hash; blob = r.blob; }
    return blob ? { hash, blob } : null;
  }

  async pass() {
    const ad = this.adapter;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.set('offline', 'Drive thumbnails continue when you are back online.'); return 'offline'; }
    if (!ad.hasValidToken()) { this.set('signed-out', 'Sign in to Google Drive to set thumbnails.'); return 'signed-out'; }
    if (!this.allowed()) { this.set('needs-access', 'Allow editing so the app can put covers on your Drive files.'); return 'needs-access'; }
    this.set('running');
    const remote = await ad.listThumbState();
    const byId = new Map(remote.map((f) => [f.id, f]));
    const list = this.tracks().filter((t) => byId.has(t.fileId));
    this.total = list.length; this.done = 0; this.failed = 0; this.skipped = 0;
    const todo = [];
    for (const t of list) {
      const f = byId.get(t.fileId);
      const mark = (f.appProperties && f.appProperties[THUMB_PROP]) || '';
      const known = this.art.hashFor(t);           // current cover hash if this device already read it
      const forced = this.force.has(t.fileId);
      if (!forced && mark && known && mark === known) this.done++;
      else todo.push({ t, mark });
    }
    this.dispatchEvent(new Event('progress'));
    let fails = 0;
    for (const { t, mark } of todo) {
      this.force.delete(t.fileId);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) { this.set('offline', 'Drive thumbnails continue when you are back online.'); return 'offline'; }
      try {
        const cover = await this.coverBlob(t);
        if (!cover) { this.skipped++; continue; }           // no embedded cover: nothing to put on Drive
        if (mark === cover.hash) { this.done++; this.dispatchEvent(new Event('progress')); continue; }
        const payload = await thumbnailPayload(cover.blob);
        if (!payload) { this.skipped++; continue; }
        await this.withRetry(() => ad.setThumbnail(t.fileId, { ...payload, hash: cover.hash }));
        this.done++; fails = 0;
      } catch (e) {
        if (e && e.name === 'EditAccessError') { this.set('needs-access', 'Allow editing so the app can put covers on your Drive files.'); return 'needs-access'; }
        if (e && e.name === 'AuthRequiredError') { this.set('signed-out', 'Sign in to Google Drive to set thumbnails.'); return 'signed-out'; }
        this.failed++; fails++;
        if (fails >= 5) { this.set('error', 'Drive kept refusing. It will try again later.'); this.schedule(5 * 60000); return 'error'; }
      }
      this.dispatchEvent(new Event('progress'));
      await new Promise((r) => setTimeout(r, this.gapMs));   // a few files per second, never a burst
    }
    this.set(this.failed ? 'error' : 'done', this.failed ? this.failed + ' could not be set. It will try again later.' : '');
    if (this.failed) this.schedule(5 * 60000);
    return this.state;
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
