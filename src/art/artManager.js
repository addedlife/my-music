// Cover art: extract the embedded APIC from a track (cached blob, else a Drive Range request for just the ID3 tag),
// dedupe by image hash in IndexedDB, keep a 160px thumbnail for rows and the full image for Now Playing,
// and fill every <div class="art" data-fid="..."> the UI renders. Everything is lazy and non-blocking.
import { extractArt, readFromBlob, readFromBytes } from './id3.js';
import { sha256Hex, squareJpeg, blobToDataUrl } from './image.js';
import * as idb from '../storage/idb.js';

const THUMB_PX = 160;
const NEG_TTL = 60 * 60 * 1000;   // re-check "no art" results after an hour (files may be replaced with art-bearing versions)
const FAIL_RETRY = 60 * 1000;     // transient failures: try again after a minute
const ART_SCHEMA = 2;             // bump to drop every saved "no cover" answer on the next launch
const fpOf = (info) => (info ? info.md5 || info.modifiedTime || '' : '');

export class ArtManager extends EventTarget {
  constructor() {
    super();
    this.adapter = null; this.getTrack = () => null; this.getInfo = () => null; this.concurrency = 3;
    this.map = new Map();        // key -> { hash|null, size, at }
    this.thumbUrls = new Map();  // hash -> object URL (160px JPEG)
    this.fullUrls = new Map();   // hash -> object URL (original image)
    this.fullLoading = new Map();
    this.inflight = new Map();   // key -> Promise
    this.failedAt = new Map();
    this.sized = new Map();      // hash -> Promise<[{src,sizes,type}...]> for MediaSession
    this.queue = []; this.active = 0;
    this.stats = { remote: 0, blob: 0 };
  }

  attach({ adapter, getTrack, getInfo, concurrency }) { this.adapter = adapter; if (getTrack) this.getTrack = getTrack; if (getInfo) this.getInfo = getInfo; if (concurrency) this.concurrency = concurrency; }

  async init() {
    try {
      const [entries, thumbs] = await Promise.all([idb.artMapAll(), idb.artThumbAll()]);
      // Upgrade: "this song has no cover" answers saved by an older version are thrown away (the files may have been replaced since)
      if ((await idb.metaGet('artSchema')) !== ART_SCHEMA) {
        const neg = entries.filter(([, v]) => !v || !v.hash).map(([k]) => k);
        if (neg.length) await idb.artMapDelete(neg).catch(() => {});
        const drop = new Set(neg); entries.splice(0, entries.length, ...entries.filter(([k]) => !drop.has(k)));
        await idb.metaSet('artSchema', ART_SCHEMA).catch(() => {});
      }
      for (const [k, v] of entries) this.map.set(k, v);
      for (const t of thumbs || []) if (t && t.blob) this.thumbUrls.set(t.hash, URL.createObjectURL(t.blob));
    } catch {}
  }

  keyFor(track) { return track ? (track.artId ? 'a:' + track.artId : 'f:' + track.fileId) : ''; }
  hashFor(track) { const e = this.map.get(this.keyFor(track)); return e ? e.hash : null; }
  // Does this track still need a look? (unknown, size changed, or an old "no art" answer)
  // Drive's own listing (size + md5/modifiedTime) is the truth about the file; the library index may lag behind it.
  sizeOf(track) { const i = this.getInfo(track.fileId); return (i && i.size) || track.size || 0; }
  isValid(track) {
    const e = this.map.get(this.keyFor(track)); if (!e) return false;
    const fp = fpOf(this.getInfo(track.fileId));
    if (fp && e.fp && e.fp !== fp) return false;                   // the file changed on Drive since this cover was read
    if (!e.hash && Date.now() - e.at >= NEG_TTL) return false;     // re-check "no cover" answers after an hour
    return track.artId ? true : e.size === this.sizeOf(track);
  }
  // fileIds whose Drive file no longer matches the cover we cached for it
  changedIds(driveInfo) {
    const out = [];
    for (const [fid, info] of driveInfo || []) {
      const t = this.getTrack(fid); const e = this.map.get(this.keyFor(t || { fileId: fid })); if (!e) continue;
      const fp = fpOf(info);
      if (e.fp && fp ? e.fp !== fp : (info.size && e.size && e.size !== info.size)) out.push(fid);
    }
    return out;
  }
  // Forget the cover (and any "no cover" answer) of replaced files and look again at the ones on screen
  invalidate(ids) {
    const keys = [];
    for (const id of ids) { const t = this.getTrack(id); const k = this.keyFor(t || { fileId: id }); keys.push(k); this.map.delete(k); this.failedAt.delete(k); const it = this.inflight.get(k); if (it && it.item) this.queue = this.queue.filter((x) => x !== it.item); }
    idb.artMapDelete(keys).catch(() => {});
    this.rescan();
  }

  // Synchronous: object URL if we already have the picture in memory, else null (UI shows the generated tile).
  urlFor(track, kind = 'thumb') {
    const hash = this.hashFor(track); if (!hash) return null;
    if (kind === 'full') { const f = this.fullUrls.get(hash); if (f) return f; this.ensureFull(hash); }
    return this.thumbUrls.get(hash) || null;
  }

  async ensureFull(hash) {
    if (this.fullUrls.has(hash)) return this.fullUrls.get(hash);
    if (!this.fullLoading.has(hash)) {
      this.fullLoading.set(hash, idb.artFullGet(hash).then((b) => {
        if (b) { const u = URL.createObjectURL(b); this.fullUrls.set(hash, u); this.changed(hash); return u; }
        return null;
      }).catch(() => null).finally(() => this.fullLoading.delete(hash)));
    }
    return this.fullLoading.get(hash);
  }

  // ---------- requests ----------
  request(track, { high = false, blob = null } = {}) {
    if (!track || !track.fileId) return Promise.resolve(null);
    const key = this.keyFor(track);
    if (this.isValid(track)) return Promise.resolve(this.hashFor(track));
    if (this.inflight.has(key)) { const it = this.inflight.get(key); if (high && it.item) { it.item.high = true; if (!it.item.started) { this.queue = this.queue.filter((x) => x !== it.item); this.queue.push(it.item); this.pump(); } } return it.promise; }
    if (!blob && this.failedAt.has(key) && Date.now() - this.failedAt.get(key) < FAIL_RETRY) return Promise.resolve(this.hashFor(track));
    const item = { track, key, high, blob, started: false };
    const promise = new Promise((resolve) => { item.resolve = resolve; });
    this.inflight.set(key, { promise, item });
    this.queue.push(item);
    this.pump();
    return promise;
  }

  pump() {
    while (this.active < this.concurrency && this.queue.length) {
      // newest-first: after a fast scroll the rows on screen now matter, not the ones we flew past
      let idx = -1;
      for (let i = this.queue.length - 1; i >= 0; i--) if (this.queue[i].high) { idx = i; break; }
      if (idx < 0) idx = this.queue.length - 1;
      const item = this.queue.splice(idx, 1)[0];
      if (!item.high && !item.blob && typeof document !== 'undefined' && !document.querySelector('.art[data-fid="' + CSS.escape(item.track.fileId) + '"]')) { // scrolled away
        this.inflight.delete(item.key); item.resolve(this.hashFor(item.track)); continue;
      }
      item.started = true; this.active++;
      this.run(item).catch(() => {}).finally(() => { this.active--; this.inflight.delete(item.key); item.resolve(this.hashFor(item.track)); this.pump(); });
    }
  }

  async run({ track, key, blob }) {
    try {
      let found; let useBlob = blob || await idb.getCached(track.fileId).catch(() => null);
      if (this.rangeErrors >= 3 && Date.now() - (this.rangeErrorAt || 0) >= FAIL_RETRY) this.rangeErrors = 0; // a short outage must not stop covers for the whole session
      const ad = this.adapter;
      if (ad && ad.fetchRange && !ad.hasValidToken() && ad.canRefreshSilently && ad.canRefreshSilently()) await ad.ensureAuth().catch(() => false);
      const online = !!(ad && ad.fetchRange && ad.hasValidToken() && !(this.rangeErrors >= 3));
      // A downloaded copy of an older file (different size than the library says) loses to a fresh range read when online
      const want = this.sizeOf(track);
      if (useBlob && online && want && useBlob.size !== want && !blob) useBlob = null;
      if (useBlob) { this.stats.blob++; found = await extractArt(readFromBlob(useBlob)); }
      else {
        if (!online) return; // not signed in: leave the tile, try again after sign-in (rescan)
        this.stats.remote++;
        found = await extractArt((s, e) => this.adapter.fetchRange(track.fileId, s, e));
        this.rangeErrors = 0;
      }
      const entry = { hash: null, size: this.sizeOf(track), fp: fpOf(this.getInfo(track.fileId)), at: Date.now() };
      if (found && found.data && found.data.length) entry.hash = await this.store(found);
      this.map.set(key, entry);
      idb.artMapPut(key, entry).catch(() => {});
      this.failedAt.delete(key);
      this.changed(entry.hash);
    } catch (e) {
      if (e && e.name === 'AuthRequiredError') return;
      if (e && e.name === 'TypeError') { this.rangeErrors = (this.rangeErrors || 0) + 1; this.rangeErrorAt = Date.now(); } // network/CORS failure: after 3 in a row stop range reads (covers still come from played / downloaded files)
      this.failedAt.set(key, Date.now());
    }
  }

  // Save a picture once per distinct image (hash of the bytes); returns the hash.
  async store({ mime, data }) {
    const hash = await sha256Hex(data);
    if (this.thumbUrls.has(hash)) return hash;
    const full = new Blob([data.slice()], { type: mime });
    let thumb;
    try { thumb = await squareJpeg(full, THUMB_PX, 0.84); } catch { thumb = full; }
    await idb.artPut(hash, thumb, full).catch(() => {});
    this.thumbUrls.set(hash, URL.createObjectURL(thumb));
    return hash;
  }

  // The cover of one song for other jobs (Drive thumbnails): uses the cache, otherwise reads the tag now,
  // regardless of whether the row is on screen. Returns { hash, blob } or null when the song has no cover.
  async coverOf(track) {
    if (!track || !track.fileId) return null;
    const key = this.keyFor(track);
    if (!this.isValid(track)) {
      if (this.inflight.has(key)) await this.inflight.get(key).promise.catch(() => {});
      if (!this.isValid(track)) await this.run({ track, key, blob: null }).catch(() => {});
    }
    const hash = this.hashFor(track); if (!hash) return null;
    let blob = await idb.artFullGet(hash).catch(() => null);
    if (!blob) {
      try {
        const cached = await idb.getCached(track.fileId).catch(() => null);
        const found = cached ? await extractArt(readFromBlob(cached)) : (this.adapter && this.adapter.fetchRange && this.adapter.hasValidToken() ? await extractArt((s, e) => this.adapter.fetchRange(track.fileId, s, e)) : null);
        if (found && found.data && found.data.length) { await this.store(found); blob = new Blob([found.data.slice()], { type: found.mime }); }
      } catch { return null; }
    }
    return blob ? { hash, blob } : null;
  }

  async extractFromBlob(blob) {
    const found = await extractArt(readFromBlob(blob));
    return found ? { mime: found.mime, bytes: found.data.length, hash: await sha256Hex(found.data) } : null;
  }

  // ---------- MediaSession ----------
  // [{src,sizes,type}] in 192 and 512 (data: URLs, so iOS/Android notifications never need the page to serve them), or null.
  async mediaArtwork(track) {
    try {
      await this.request(track, { high: true });
      const hash = this.hashFor(track); if (!hash) return null;
      if (!this.sized.has(hash)) {
        this.sized.set(hash, (async () => {
          const full = await idb.artFullGet(hash); if (!full) return null;
          const out = [];
          for (const px of [192, 512]) out.push({ src: await blobToDataUrl(await squareJpeg(full, px, 0.9)), sizes: px + 'x' + px, type: 'image/jpeg' });
          return out;
        })().catch(() => { this.sized.delete(hash); return null; }));
        if (this.sized.size > 8) this.sized.delete(this.sized.keys().next().value);
      }
      return await this.sized.get(hash);
    } catch { return null; }
  }

  // ---------- DOM ----------
  changed(hash) { this.dispatchEvent(new CustomEvent('art', { detail: { hash } })); this.refreshDom(); }

  // One IntersectionObserver per scrolling container, so the 160px margin counts inside the scroller (a margin on the
  // page viewport can't reach rows the scroller clips), which lets covers arrive just before a row scrolls into view.
  ioFor(el) {
    let root = el.parentElement;
    while (root && root !== document.body) { const o = getComputedStyle(root).overflowY; if (o === 'auto' || o === 'scroll') break; root = root.parentElement; }
    if (!root || root === document.body) root = null;
    const key = root || document;
    if (!this.ios.has(key)) {
      this.ios.set(key, new IntersectionObserver((entries) => {
        for (const en of entries) {
          if (!en.isIntersecting) continue;
          this.ios.get(key).unobserve(en.target);
          const t = this.getTrack(en.target.dataset.fid);
          if (t && !this.isValid(t)) this.request(t);
        }
      }, { root, rootMargin: '160px 0px' }));
    }
    return this.ios.get(key);
  }

  observe() {
    if (this.mo || typeof IntersectionObserver === 'undefined') return;
    this.ios = new Map();
    this.mo = new MutationObserver((muts) => { for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) this.scan(n); });
    this.mo.observe(document.body, { childList: true, subtree: true });
    this.scan(document.body);
  }

  scan(root) {
    const els = root.matches && root.matches('.art[data-fid]') ? [root] : [];
    if (root.querySelectorAll) els.push(...root.querySelectorAll('.art[data-fid]'));
    for (const el of els) this.hydrate(el);
  }
  rescan() { if (this.mo) this.scan(document.body); }

  hydrate(el) {
    const t = this.getTrack(el.dataset.fid); if (!t) return;
    const hash = this.hashFor(t);
    if (hash) this.applyEl(el, hash);
    if (!this.isValid(t) && this.mo && el.isConnected) this.ioFor(el).observe(el);
  }

  applyEl(el, hash) {
    const big = el.classList.contains('xl');
    let url = big ? (this.fullUrls.get(hash) || this.thumbUrls.get(hash)) : this.thumbUrls.get(hash);
    if (big && !this.fullUrls.has(hash)) this.ensureFull(hash);
    if (!url) return;
    let img = el.querySelector(':scope > img.art-img');
    if (img) { if (img.getAttribute('src') !== url) img.src = url; if (img.complete) el.classList.add('has-img'); return; }
    img = document.createElement('img');
    img.className = 'art-img'; img.alt = ''; img.draggable = false; img.decoding = 'async';
    img.onload = () => el.classList.add('has-img');
    img.src = url;
    el.insertBefore(img, el.firstChild);
  }

  refreshDom() {
    if (typeof document === 'undefined') return;
    for (const el of document.querySelectorAll('.art[data-fid]')) {
      const t = this.getTrack(el.dataset.fid); if (!t) continue;
      const hash = this.hashFor(t); if (hash) this.applyEl(el, hash);
    }
  }
}

export const art = new ArtManager();
