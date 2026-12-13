// App-shell service worker: offline launch. Never caches Google APIs or audio (audio lives in IndexedDB).
// The build fills PRECACHE with every built file (see vite.config.js), so the very first online
// visit caches the whole app shell and the next launch works with no network at all.
const BUILD = '8127b9c554ed';
const PRECACHE = ["./assets/index-CHkvij1j.js","./assets/index-DHMWzL3D.css","./icon-192.png","./icon-512.png","./index.html","./manifest.webmanifest","./robots.txt"];
const CACHE = 'dmp-shell-' + BUILD;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...new Set([...SHELL, ...PRECACHE])])).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('dmp-shell-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); return r; }).catch(() => caches.match('./index.html', { ignoreVary: true }).then((r) => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => {
    if (hit) return hit;
    return fetch(req).then((r) => { if (r.ok && url.pathname.includes('/assets/')) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; });
  }));
});
