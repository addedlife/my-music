// "Is a newer build live than the one I'm running?" Port of the Shamash update watcher.
// The build publishes version.json ({ version, buildTime, minSafeVersion, notes[] }) next to the app. A running copy
// polls it (on launch, on coming back to the app, when the network returns, and every 15 minutes) and announces
// a newer version with UPDATE_AVAILABLE_EVENT. Nothing reloads by itself unless the build says this copy is unsafe.
import { APP_VERSION } from '../version.js';

export const UPDATE_AVAILABLE_EVENT = 'dmp-update:available';
const SEEN_KEY = 'dmp:last-seen-version';
const AT_KEY = 'dmp:updated-at';
const FROM_KEY = 'dmp:updated-from';
export const JUST_UPDATED_WINDOW_MS = 5 * 60 * 1000;
const POLL_MS = 15 * 60 * 1000;
const MIN_GAP_MS = 20 * 1000; // floor between checks so foregrounding can't spam

let pending = null;
export const pendingUpdateInfo = () => pending;
export function setPendingForTest(p) { pending = p; }

const rd = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const wr = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

export function isNewer(candidate, current) {
  if (typeof candidate !== 'string' || !candidate) return false;
  if (candidate === current) return false;
  const a = candidate.split('.').map((n) => parseInt(n, 10));
  const b = String(current).split('.').map((n) => parseInt(n, 10));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = Number.isFinite(a[i]) ? a[i] : 0; const y = Number.isFinite(b[i]) ? b[i] : 0;
    if (x !== y) return x > y;
  }
  return false;
}

// Call once at boot: remembers which version ran last, so the first launch after an update can say "Just updated".
export function recordBootVersion(version = APP_VERSION) {
  const seen = rd(SEEN_KEY);
  if (seen && seen !== version) { wr(AT_KEY, String(Date.now())); wr(FROM_KEY, seen); }
  wr(SEEN_KEY, version);
}
export function readJustUpdated(version = APP_VERSION) {
  const at = parseInt(rd(AT_KEY) || '', 10);
  if (!Number.isFinite(at) || Date.now() - at > JUST_UPDATED_WINDOW_MS) return null;
  return { at, from: rd(FROM_KEY) || null, version };
}

// Pure: what a version.json means for the running version.
export function evaluateManifest(data, current = APP_VERSION) {
  if (!data || typeof data !== 'object') return { kind: 'none' };
  if (isNewer(data.minSafeVersion, current)) return { kind: 'force' };
  if (isNewer(data.version, current)) {
    return { kind: 'available', info: { version: data.version, buildTime: data.buildTime || null, notes: Array.isArray(data.notes) ? data.notes.filter((n) => typeof n === 'string' && n.trim()) : [] } };
  }
  return { kind: 'none' };
}

export function manifestUrl() { return new URL('version.json', document.baseURI).href + '?t=' + Date.now(); }

let announced = null; let lastCheck = 0;
// force: ignore the minimum gap (the "Check for updates" button). Resolves to the evaluation, or null if it couldn't check.
export async function checkForUpdate({ force = false, fetchImpl } = {}) {
  const now = Date.now();
  if (!force && now - lastCheck < MIN_GAP_MS) return null;
  lastCheck = now;
  try {
    // keep the service worker itself fresh too: a stuck old shell is replaced as soon as a new sw.js exists
    try { const reg = await navigator.serviceWorker?.getRegistration?.(); reg && reg.update && reg.update().catch(() => {}); } catch {}
    const res = await (fetchImpl || fetch)(manifestUrl(), { cache: 'no-store' });
    if (!res.ok) return null;
    const ev = evaluateManifest(await res.json());
    if (ev.kind === 'force') { applyUpdate(); return ev; }
    if (ev.kind === 'available' && (force || announced !== ev.info.version)) {
      announced = ev.info.version; pending = ev.info;
      window.dispatchEvent(new CustomEvent(UPDATE_AVAILABLE_EVENT, { detail: pending }));
    }
    return ev;
  } catch { return null; }
}

export function watchForUpdates() {
  if (typeof window === 'undefined') return () => {};
  let stopped = false;
  const check = () => { if (!stopped) checkForUpdate(); };
  const onVisible = () => { if (document.visibilityState === 'visible') check(); };
  const kickoff = setTimeout(check, 2500); // on launch
  const timer = setInterval(check, POLL_MS);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', check);
  window.addEventListener('pageshow', check);
  const onSw = (e) => { if (e.data && e.data.type === 'dmp-sw-ping') { try { navigator.serviceWorker.controller && navigator.serviceWorker.controller.postMessage({ type: 'dmp-ack' }); } catch {} checkForUpdate({ force: true }); } };
  try { navigator.serviceWorker && navigator.serviceWorker.addEventListener('message', onSw); } catch {}
  return () => { stopped = true; clearTimeout(kickoff); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', check); window.removeEventListener('pageshow', check); try { navigator.serviceWorker && navigator.serviceWorker.removeEventListener('message', onSw); } catch {} };
}

// Reload onto the newest build. Removes the service worker and its shell caches first (downloads, playlists and
// ratings live in IndexedDB and are untouched), so the page can never come back on a stale shell.
export async function applyUpdate() {
  try { if ('caches' in window) await Promise.all((await caches.keys()).map((k) => caches.delete(k))); } catch {}
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(regs.map((r) => { try { r.waiting && r.waiting.postMessage({ type: 'SKIP_WAITING' }); } catch {} return r.unregister().catch(() => {}); }));
  } catch {}
  try { location.reload(); } catch {}
}
