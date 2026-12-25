// App-shell service worker: offline launch + an update path that cannot get stuck.
// The build fills PRECACHE with every built file (see vite.config.js) and versions the cache, so the very first online
// visit caches the whole app shell and the next launch works with no network at all. Never caches Google APIs or audio
// (audio lives in IndexedDB).
const BUILD = '0a8855ca4a28';
const PRECACHE = ["./apple-touch-icon.png","./assets/index-CPjOhs3a.js","./assets/index-DL2MDVXU.css","./favicon-32.png","./favicon.ico","./icon-192.png","./icon-512.png","./icon-maskable-512.png","./index.html","./manifest.webmanifest","./robots.txt"];
const CACHE = 'dmp-shell-' + BUILD;
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png'];
const fresh = (u) => new Request(u, { cache: 'reload' }); // never fill the shell from the browser's HTTP cache

self.addEventListener('install', (e) => {
  // skipWaiting: a new worker never sits "waiting" behind an old tab, which is how installed apps got stuck on an old shell
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([...new Set([...SHELL, ...PRECACHE])].map(fresh))).then(() => self.skipWaiting()));
});
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if (e.data && e.data.type === 'dmp-ack' && e.source) acks.add(e.source.id);
});
const acks = new Set();

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    const hadOld = keys.some((k) => k.startsWith('dmp-shell-') && k !== CACHE);
    await Promise.all(keys.filter((k) => k.startsWith('dmp-shell-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    if (!hadOld) return;
    // An upgrade over an older worker. Open copies of this version answer the ping (and show their own "Update" pill);
    // any copy that stays silent is an older build that cannot offer the update, so it is reloaded onto the new one.
    const wins = await self.clients.matchAll({ type: 'window' });
    acks.clear();
    wins.forEach((c) => { try { c.postMessage({ type: 'dmp-sw-ping' }); } catch {} });
    await new Promise((r) => setTimeout(r, 2500));
    for (const c of wins) { if (!acks.has(c.id)) { try { await c.navigate(c.url); } catch {} } }
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const file = url.pathname.slice(url.pathname.lastIndexOf('/') + 1);
  if (file === 'version.json' || file === 'sw.js') return; // always straight from the network
  if (req.mode === 'navigate') {
    // network first, and revalidated: the page that opens is the latest deployed one, the cache is only the offline fallback
    e.respondWith(fetch(req.url, { cache: 'no-cache', credentials: 'same-origin' }).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); } return r; }).catch(() => caches.match('./index.html', { ignoreVary: true }).then((r) => r || caches.match('./'))));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true, ignoreVary: true }).then((hit) => {
    if (hit) return hit;
    return fetch(req).then((r) => { if (r.ok && url.pathname.includes('/assets/')) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return r; });
  }));
});
