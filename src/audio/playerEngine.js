import { PlaySession, listenDelta, wallDelta } from './playTracker.js';
import { makeToneWav } from '../drive/wav.js';
import { pushHistory, prevAction } from './playHistory.js';
import { shortModel } from '../utils/normalize.js';

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
export const SLEEP_OPTIONS = [
  { id: 'off', label: 'Off' }, { id: '15', label: '15 minutes' }, { id: '30', label: '30 minutes' }, { id: '60', label: '60 minutes' }, { id: 'track', label: 'End of track' },
];

function shuffleArr(a) { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; }

export class PlayerEngine extends EventTarget {
  constructor({ getTrack, resolveBlob, isCached, protect, onPlay, onSkip, onListen, onSessionListen, onDuration, artworkUrl, getArtwork, onError }) {
    super();
    Object.assign(this, { getTrack, resolveBlob, isCached, protect, onPlay, onSkip, onListen, onSessionListen, onDuration, artworkUrl, getArtwork, onError });
    // ONE persistent <audio> element for the whole app lifetime.
    const a = document.createElement('audio');
    a.id = 'dmp-audio'; a.preload = 'auto'; a.setAttribute('playsinline', ''); a.setAttribute('webkit-playsinline', '');
    document.body.appendChild(a);
    this.audio = a;
    this.queue = []; this.baseQueue = []; this.index = -1;
    this.history = []; // ids of songs that really played before the current one, newest last (what Previous returns to)
    this.shuffle = false; this.repeat = 'off'; this.rate = 1; this.sleep = 'off'; this.sleepEndsAt = 0; this.sleepTimer = null;
    this.current = null; this.currentUrl = null; this.prefetched = null; this.prefetching = null; this.fetchCtl = null;
    this.loading = false; this.lastError = '';
    this.unlockUrl = null;
    this.prefetchTimer = null; this.aheadCtl = null; this.prefetchDelayMs = 6000;
    this.loadGen = 0; this.currentRetries = 0; this.currentSource = ''; this.wantAutoplay = true; this.prefetchMaxAgeMs = 90000;
    this.bind();
    this.setupMediaSession();
  }

  bind() {
    const a = this.audio;
    // iOS Safari only counts a real user activation (touchend / pointerup / click), not pointerdown,
    // and one early attempt can fail. So keep listening on those events until the silent play resolves.
    const unlockEvents = ['touchend', 'pointerup', 'click', 'keydown'];
    let unlocking = false;
    const removeUnlock = () => { for (const ev of unlockEvents) document.removeEventListener(ev, unlock, { capture: true }); };
    const unlock = () => {
      if (unlocking) return;
      if (a.src && a.src !== this.unlockUrl) { removeUnlock(); return; } // a real song already played: unlocked
      try {
        if (!this.unlockUrl) this.unlockUrl = URL.createObjectURL(makeToneWav({ seconds: 0.05, volume: 0 }));
        if (a.src !== this.unlockUrl) a.src = this.unlockUrl;
        unlocking = true;
        const p = a.play();
        if (!p) { unlocking = false; return; }
        p.then(() => {
          removeUnlock();
          if (a.src === this.unlockUrl) a.pause();
        }).catch(() => {}).finally(() => { unlocking = false; });
      } catch { unlocking = false; }
    };
    for (const ev of unlockEvents) document.addEventListener(ev, unlock, { capture: true, passive: true });
    a.addEventListener('timeupdate', () => this.onTime());
    a.addEventListener('seeked', () => { if (this.current) this.current.lastTime = a.currentTime; this.updatePosition(); this.emitTime(); });
    a.addEventListener('loadedmetadata', () => {
      if (this.current && a.src === this.currentUrl) {
        this.current.session.setDuration(a.duration);
        this.onDuration && this.onDuration(this.current.id, a.duration);
      }
      this.updatePosition(); this.emitChange();
    });
    a.addEventListener('ratechange', () => this.updatePosition());
    a.addEventListener('play', () => { this.setPlaybackState('playing'); this.emitChange(); });
    a.addEventListener('pause', () => { this.setPlaybackState('paused'); this.commitListen(); this.emitChange(); });
    a.addEventListener('ended', () => this.onEnded());
    a.addEventListener('error', () => {
      if (!this.current || !this.currentUrl || a.src !== this.currentUrl) return;
      const code = a.error ? a.error.code : 0;
      if (code === 1) return; // MEDIA_ERR_ABORTED: superseded or interrupted load, not a broken song
      if (this.currentRetries < 1) {
        this.retryCurrent();
        return;
      }
      this.lastError = 'This song could not be played';
      this.onError && this.onError(this.lastError);
      this.emitChange();
    });
    window.addEventListener('pagehide', () => this.commitListen());
  }

  get track() { return this.current ? this.getTrack(this.current.id) : null; }
  get currentId() { return this.current ? this.current.id : null; }
  get isPlaying() { return !!this.current && !this.audio.paused && !this.audio.ended; }
  get duration() { const d = this.audio.duration; return Number.isFinite(d) ? d : (this.track ? this.track.durationSec : 0); }
  get currentTime() { return this.audio.currentTime || 0; }

  emitChange() { this.dispatchEvent(new Event('change')); }
  emitTime() { this.dispatchEvent(new Event('time')); }

  // ---------- queue ----------
  playList(ids, startIndex = 0, { shuffle } = {}) {
    if (!ids.length) return;
    if (shuffle !== undefined) this.shuffle = shuffle;
    this.baseQueue = ids.slice();
    const startId = ids[Math.max(0, Math.min(startIndex, ids.length - 1))];
    if (this.shuffle) {
      const pick = shuffle && startIndex === 0 ? ids[Math.floor(Math.random() * ids.length)] : startId;
      this.queue = [pick, ...shuffleArr(ids.filter((x) => x !== pick))];
      this.loadIndex(0, 'change');
    } else {
      this.queue = ids.slice();
      this.loadIndex(ids.indexOf(startId), 'change');
    }
  }
  playNext(id) {
    if (!this.current) { this.playList([id]); return; }
    this.queue.splice(this.index + 1, 0, id);
    const bi = this.baseQueue.indexOf(this.current.id);
    this.baseQueue.splice(bi + 1, 0, id);
    this.invalidatePrefetch(); this.emitChange();
  }
  addToQueue(id) {
    if (!this.current) { this.playList([id]); return; }
    this.queue.push(id); this.baseQueue.push(id);
    this.invalidatePrefetch(); this.emitChange();
  }
  removeFromQueue(pos) {
    if (pos === this.index || pos < 0 || pos >= this.queue.length) return;
    const [id] = this.queue.splice(pos, 1);
    if (pos < this.index) this.index--;
    const bi = this.baseQueue.indexOf(id); if (bi >= 0) this.baseQueue.splice(bi, 1);
    this.invalidatePrefetch(); this.emitChange();
  }
  jumpTo(pos) { if (pos >= 0 && pos < this.queue.length) this.loadIndex(pos, 'skip'); }
  // A deleted song leaves the queue; if it was playing, move to the next song (or stop when none is left).
  removeTrack(id) {
    const wasCurrent = this.current && this.current.id === id;
    const wasPlaying = this.isPlaying;
    const at = this.index;
    this.queue = this.queue.filter((x) => x !== id);
    this.baseQueue = this.baseQueue.filter((x) => x !== id);
    this.history = this.history.filter((x) => x !== id);
    if (this.prefetched && this.prefetched.id === id) { URL.revokeObjectURL(this.prefetched.url); this.prefetched = null; }
    if (this.prefetching && this.prefetching.id === id) { this.prefetching.ctl.abort(); this.prefetching = null; }
    if (!wasCurrent) {
      if (this.current) this.index = Math.max(0, this.queue.indexOf(this.current.id));
      this.invalidatePrefetch(); this.emitChange(); return;
    }
    if (this.queue.length) { this.loadIndex(Math.min(at, this.queue.length - 1), 'change', { autoplay: wasPlaying, fromHistory: true }); return; }
    this.finalize('change');
    if (this.fetchCtl) this.fetchCtl.abort();
    this.current = null; this.index = -1; this.loading = false;
    try { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); } catch {}
    if (this.currentUrl) { URL.revokeObjectURL(this.currentUrl); this.currentUrl = null; }
    this.setPlaybackState('none');
    this.emitChange();
  }
  upNext() { return this.queue.slice(this.index + 1); }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.current) {
      const cur = this.current.id;
      if (this.shuffle) { this.queue = [cur, ...shuffleArr(this.baseQueue.filter((x) => x !== cur))]; this.index = 0; }
      else { this.queue = this.baseQueue.slice(); this.index = Math.max(0, this.queue.indexOf(cur)); }
    }
    this.invalidatePrefetch(); this.emitChange();
  }
  cycleRepeat() { this.repeat = this.repeat === 'off' ? 'all' : this.repeat === 'all' ? 'one' : 'off'; this.invalidatePrefetch(); this.emitChange(); }
  setRate(r) { this.rate = r; this.audio.defaultPlaybackRate = r; this.audio.playbackRate = r; this.emitChange(); }
  setSleep(mode) {
    clearTimeout(this.sleepTimer); this.sleepTimer = null; this.sleep = mode; this.sleepEndsAt = 0;
    const mins = Number(mode);
    if (mins > 0) {
      this.sleepEndsAt = Date.now() + mins * 60000;
      this.sleepTimer = setTimeout(() => { this.pause(); this.sleep = 'off'; this.sleepEndsAt = 0; this.emitChange(); }, mins * 60000);
    }
    this.emitChange();
  }

  nextIndex() {
    if (this.index + 1 < this.queue.length) return this.index + 1;
    if (this.repeat === 'all' && this.queue.length) return 0;
    return -1;
  }

  // ---------- loading ----------
  finalize(reason) {
    if (!this.current) return;
    const s = this.current.session;
    this.commitListen();
    if (reason === 'skip' && s.isSkip()) this.onSkip && this.onSkip(this.current.id, s.wall);
  }
  commitListen() {
    if (!this.current) return;
    const d = this.current.session.takeUncommittedListen();
    if (d > 0) this.onListen && this.onListen(this.current.id, d);
    // The play event keeps growing with the session, so history holds the whole session's listen time.
    const s = this.current.session;
    if (s.eventId && this.onSessionListen) this.onSessionListen(s.eventId, s.wall);
  }

  revokeSoon(url) {
    if (!url) return;
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch {} }, 2000);
  }

  loadIndex(i, reason = 'change', { autoplay = true, fromHistory = false, fresh = false } = {}) {
    if (i < 0 || i >= this.queue.length) return;
    this.finalize(reason);
    // Leaving a song for a different one puts it on the history stack. Going back through the stack does not.
    if (this.current && !fromHistory && this.current.id !== this.queue[i]) this.history = pushHistory(this.history, this.current.id);
    if (this.fetchCtl) this.fetchCtl.abort(); // cancel any in-flight stream fetch
    const gen = ++this.loadGen;
    const ctl = new AbortController(); this.fetchCtl = ctl;
    const id = this.queue[i];
    this.index = i;
    this.currentRetries = 0;
    this.wantAutoplay = autoplay;
    this.prefetchSoon = reason === 'skip' || reason === 'change'; // after a skip or queue jump, line up the next song at once
    const track = this.getTrack(id);
    this.current = { id, session: new PlaySession(id, track ? track.durationSec : 0), lastTime: 0 };
    this.lastError = '';
    this.updateMetadata();
    if (!fresh && this.prefetched && this.prefetched.id === id) {
      // Synchronous fast path: keeps background advance working when the screen is locked.
      // If the prefetched blob URL has been sitting around (e.g. long song or pause on iOS),
      // mint a fresh blob URL synchronously from the kept in-memory Blob.
      const pf = this.prefetched; this.prefetched = null;
      let url = pf.url;
      if (pf.blob && Date.now() - (pf.at || 0) > this.prefetchMaxAgeMs) {
        this.revokeSoon(url);
        url = URL.createObjectURL(pf.blob);
      }
      this.setSrc(url, autoplay, { source: 'prefetch' });
      return;
    }
    if (this.prefetching && this.prefetching.id === id) {
      this.prefetching.ctl.abort();
      this.prefetching = null;
    }
    // Stop the outgoing song right away so its ended/error/timeupdate events cannot bleed into the new track.
    const prevUrl = this.currentUrl;
    this.currentUrl = null;
    try { this.audio.pause(); } catch {}
    if (prevUrl) this.revokeSoon(prevUrl);
    this.loading = true; this.emitChange();
    const opts = fresh ? { fresh: true } : undefined;
    this.resolveBlob(track || { fileId: id }, ctl.signal, opts).then((blob) => {
      if (ctl.signal.aborted || gen !== this.loadGen) return;
      this.setSrc(URL.createObjectURL(blob), autoplay, { source: fresh ? 'fresh' : 'cache' });
    }).catch((e) => {
      if (ctl.signal.aborted || (e && e.name === 'AbortError') || gen !== this.loadGen) return;
      this.loading = false; this.lastError = (e && e.message) || 'Could not load song';
      this.onError && this.onError(this.lastError, e);
      this.emitChange();
    });
  }

  retryCurrent() {
    if (!this.current) return;
    this.currentRetries += 1;
    const gen = this.loadGen;
    const id = this.current.id;
    const track = this.getTrack(id) || { fileId: id };
    const autoplay = this.wantAutoplay;
    if (this.fetchCtl) this.fetchCtl.abort();
    const ctl = new AbortController(); this.fetchCtl = ctl;
    const old = this.currentUrl;
    this.currentUrl = null;
    try { this.audio.pause(); this.audio.removeAttribute('src'); this.audio.load(); } catch {}
    if (old) this.revokeSoon(old);
    this.loading = true; this.lastError = '';
    this.emitChange();
    this.resolveBlob(track, ctl.signal, { fresh: true }).then((blob) => {
      if (ctl.signal.aborted || gen !== this.loadGen || !this.current || this.current.id !== id) return;
      this.setSrc(URL.createObjectURL(blob), autoplay, { source: 'fresh' });
    }).catch((e) => {
      if (ctl.signal.aborted || (e && e.name === 'AbortError') || gen !== this.loadGen) return;
      this.loading = false;
      this.lastError = (e && e.name === 'AuthRequiredError') ? (e.message || 'Reconnect Google Drive') : 'This song could not be played';
      this.onError && this.onError(this.lastError, e);
      this.emitChange();
    });
  }

  setSrc(url, autoplay, { source = 'cache' } = {}) {
    const old = this.currentUrl;
    this.currentUrl = url; this.currentSource = source; this.loading = false;
    this.audio.src = url;
    this.audio.defaultPlaybackRate = this.rate; this.audio.playbackRate = this.rate;
    if (old && old !== url) this.revokeSoon(old);
    if (this.unlockUrl) { this.revokeSoon(this.unlockUrl); this.unlockUrl = null; }
    if (autoplay) {
      const p = this.audio.play();
      if (p) p.catch((e) => {
        if (!e || e.name === 'AbortError') return;
        if (e.name === 'NotAllowedError') { this.lastError = 'Tap play to start'; this.emitChange(); }
      });
    }
    this.emitChange();
    const soon = this.prefetchSoon; this.prefetchSoon = false;
    this.schedulePrefetch({ soon });
  }

  // The next songs in play order (wraps around when repeat is all).
  upcomingIds(n = 2) {
    const out = [];
    if (!this.queue.length || this.repeat === 'one') return out;
    let i = this.index;
    for (let k = 0; k < n; k++) {
      if (i + 1 < this.queue.length) i = i + 1;
      else if (this.repeat === 'all') i = 0;
      else break;
      const id = this.queue[i];
      if (this.current && id === this.current.id) break;
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }
  upcomingForCache() { return [this.current && this.current.id, ...this.upcomingIds(2)].filter(Boolean); }

  invalidatePrefetch() {
    const ni = this.nextIndex();
    const want = ni >= 0 ? this.queue[ni] : null;
    if (this.prefetched && this.prefetched.id !== want) { URL.revokeObjectURL(this.prefetched.url); this.prefetched = null; }
    if (this.prefetching && this.prefetching.id !== want) { this.prefetching.ctl.abort(); this.prefetching = null; }
    if (this.aheadCtl) { this.aheadCtl.abort(); this.aheadCtl = null; }
    this.protect && this.protect(this.upcomingForCache());
    this.schedulePrefetch({ soon: true }); // queue changed: get the new next song ready right away
  }

  async maybePrefetchFromCache() {
    const ni = this.nextIndex(); if (ni < 0) return;
    const id = this.queue[ni];
    if (this.repeat === 'one' || (this.current && id === this.current.id)) return;
    try { if (this.isCached && (await this.isCached(id))) this.prefetch(); } catch {}
  }

  // Start early: a cached next song gets its Blob URL at once, otherwise prefetch begins a few
  // seconds into playback (not at 70%), so skipping ahead or a slow connection never leaves a gap.
  schedulePrefetch({ soon = false } = {}) {
    clearTimeout(this.prefetchTimer);
    this.protect && this.protect(this.upcomingForCache());
    this.maybePrefetchFromCache();
    this.prefetchTimer = setTimeout(() => this.prefetchAhead(), soon ? 0 : this.prefetchDelayMs);
  }

  // Next song first (Blob URL ready for the synchronous swap on ended), then the one after it (into the cache).
  async prefetchAhead() {
    const ids = this.upcomingIds(2);
    if (!ids.length) return;
    const ctl = new AbortController(); this.aheadCtl = ctl;
    await this.prefetch();
    if (ctl.signal.aborted) return;
    if (this.prefetching) await new Promise((res) => { const t = setInterval(() => { if (!this.prefetching || ctl.signal.aborted) { clearInterval(t); res(); } }, 150); });
    if (ctl.signal.aborted || ids.length < 2) return;
    try {
      if (this.isCached && (await this.isCached(ids[1]))) return;
      await this.resolveBlob(this.getTrack(ids[1]) || { fileId: ids[1] }, ctl.signal); // stores it in the auto-cache
    } catch {}
  }

  prefetch() {
    const ni = this.nextIndex(); if (ni < 0) return Promise.resolve();
    const id = this.queue[ni];
    if (this.current && id === this.current.id) return Promise.resolve();
    if (this.prefetched && this.prefetched.id === id) return Promise.resolve();
    if (this.prefetching && this.prefetching.id === id) return this.prefetching.promise || Promise.resolve();
    const ctl = new AbortController();
    const promise = this.resolveBlob(this.getTrack(id) || { fileId: id }, ctl.signal).then((blob) => {
      if (ctl.signal.aborted) return;
      const ni2 = this.nextIndex();
      if (ni2 < 0 || this.queue[ni2] !== id) return; // the queue moved on while this was loading
      if (this.prefetched) this.revokeSoon(this.prefetched.url);
      this.prefetched = { id, blob, url: URL.createObjectURL(blob), at: Date.now() };
    }).catch(() => {}).finally(() => { if (this.prefetching && this.prefetching.ctl === ctl) this.prefetching = null; });
    this.prefetching = { id, ctl, promise };
    return promise;
  }

  onTime() {
    const a = this.audio;
    if (!this.current || a.src !== this.currentUrl) return;
    const t = a.currentTime;
    if (!a.paused && !a.seeking) { const rate = a.playbackRate || 1; const md = listenDelta(this.current.lastTime, t, rate); this.current.session.addListened(md, wallDelta(md, rate)); }
    this.current.lastTime = t;
    const s = this.current.session;
    if (s.shouldCountPlay()) { s.markCounted(); this.commitListen(); if (this.onPlay) s.eventId = this.onPlay(this.current.id, s.wall) || null; }
    // Near the end, make sure the next song is ready even if the early prefetch failed.
    if (a.duration > 0 && a.duration - t <= 20 && this.repeat !== 'one' && !this.prefetched) this.prefetch();
    this.emitTime();
  }

  onEnded() {
    if (!this.current || !this.currentUrl || this.audio.src !== this.currentUrl) return;
    if (this.sleep === 'track') { this.finalize('ended'); this.sleep = 'off'; this.emitChange(); return; }
    if (this.repeat === 'one') {
      this.finalize('ended');
      this.current.session = new PlaySession(this.current.id, this.audio.duration);
      this.current.lastTime = 0;
      this.audio.currentTime = 0; this.audio.play().catch(() => {});
      return;
    }
    const ni = this.nextIndex();
    if (ni < 0) { this.finalize('ended'); this.emitChange(); return; }
    this.loadIndex(ni, 'ended');
  }

  // ---------- transport ----------
  play() {
    if (!this.current) return;
    if (!this.currentUrl || this.audio.error || (this.lastError && this.lastError !== 'Tap play to start')) {
      this.loadIndex(this.index, 'change', { autoplay: true, fromHistory: true, fresh: !!this.audio.error });
      return;
    }
    if (this.lastError === 'Tap play to start') { this.lastError = ''; this.emitChange(); }
    if (this.audio.ended) this.audio.currentTime = 0;
    this.audio.play().catch((e) => {
      if (e && e.name === 'NotAllowedError') { this.lastError = 'Tap play to start'; this.emitChange(); }
    });
  }
  pause() { this.audio.pause(); }
  toggle() { this.isPlaying ? this.pause() : this.play(); }
  next() {
    const ni = this.index + 1 < this.queue.length ? this.index + 1 : (this.queue.length ? 0 : -1);
    if (ni >= 0) this.loadIndex(ni, 'skip');
  }
  // Previous: restart the song when it is more than ~3 s in, else return to the song that really played before.
  prev() {
    if (!this.current || this.index < 0) { this.seek(0); return; }
    this.history = this.history.filter((id) => this.getTrack(id)); // a song that has left the library cannot be returned to
    const a = prevAction({ history: this.history, queue: this.queue, index: this.index, currentTime: this.audio.currentTime, repeat: this.repeat, currentId: this.currentId });
    if (a.type === 'restart') { this.seek(0); return; }
    if (a.type === 'queue') { this.loadIndex(a.index, 'skip', { fromHistory: true }); return; }
    this.history = a.history;
    if (this.queue[this.index - 1] !== a.id) { // it is not the song just before this one in the queue (new list, shuffle, filter): put it there, so Next comes back to this song
      this.queue.splice(this.index, 0, a.id);
      const bi = this.baseQueue.indexOf(this.current.id); this.baseQueue.splice(bi < 0 ? this.baseQueue.length : bi, 0, a.id);
      this.loadIndex(this.index, 'skip', { fromHistory: true });
    } else this.loadIndex(this.index - 1, 'skip', { fromHistory: true });
  }
  seek(sec) {
    const d = this.duration;
    const t = Math.max(0, Math.min(Number(sec) || 0, d > 0 ? d - 0.05 : 0));
    if (this.current) this.current.lastTime = t;
    try { this.audio.currentTime = t; } catch {}
  }
  seekBy(delta) { this.seek(this.audio.currentTime + delta); }

  // ---------- media session ----------
  setupMediaSession() {
    const ms = navigator.mediaSession; if (!ms) return;
    const h = {
      play: () => this.play(), pause: () => this.pause(),
      previoustrack: () => this.prev(), nexttrack: () => this.next(),
      seekto: (d) => { if (d && d.seekTime != null) this.seek(d.seekTime); },
      seekbackward: (d) => this.seekBy(-((d && d.seekOffset) || 10)),
      seekforward: (d) => this.seekBy((d && d.seekOffset) || 10),
    };
    for (const [k, fn] of Object.entries(h)) { try { ms.setActionHandler(k, fn); } catch {} }
  }
  setPlaybackState(s) { const ms = navigator.mediaSession; if (ms) { try { ms.playbackState = s; } catch {} } }
  updateMetadata() {
    const ms = navigator.mediaSession; const t = this.track;
    if (!ms || !t || typeof MediaMetadata === 'undefined') return;
    const meta = (artwork) => new MediaMetadata({ title: t.title, artist: shortModel(t.model) || 'My Library', album: t.archive || 'Library', artwork });
    try {
      // App icon first (instant), then the track's own cover as soon as it has been read from the file.
      ms.metadata = meta([{ src: this.artworkUrl(192), sizes: '192x192', type: 'image/png' }, { src: this.artworkUrl(512), sizes: '512x512', type: 'image/png' }]);
    } catch {}
    if (this.getArtwork && this.current) {
      const id = this.current.id;
      Promise.resolve(this.getArtwork(t)).then((list) => {
        if (!list || !list.length || !this.current || this.current.id !== id) return;
        try { navigator.mediaSession.metadata = meta(list); } catch {}
      }).catch(() => {});
    }
  }
  updatePosition() {
    const ms = navigator.mediaSession; const a = this.audio;
    if (!ms || !ms.setPositionState) return;
    try {
      if (Number.isFinite(a.duration) && a.duration > 0) ms.setPositionState({ duration: a.duration, playbackRate: a.playbackRate || 1, position: Math.min(a.currentTime, a.duration) });
    } catch {}
  }
}
