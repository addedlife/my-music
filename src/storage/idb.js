// IndexedDB: meta (index/state/deviceId/...), audioBlobs (pinned offline), lruCache (auto-cached recent streams).
let dbName = 'dmp';
let dbp = null;
export function setDbName(name) { dbName = name; dbp = null; }

export function openDb() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open(dbName, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      for (const s of ['meta', 'audioBlobs', 'lruCache', 'artMap', 'artThumb', 'artFull']) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

export class QuotaError extends Error { constructor(msg) { super(msg || 'Storage is full'); this.name = 'QuotaError'; } }
export function isQuotaError(e) { return !!e && (e.name === 'QuotaExceededError' || e.name === 'QuotaError' || e.code === 22); }

async function run(store, mode, fn) {
  const db = await openDb();
  return new Promise((res, rej) => {
    let t;
    try { t = db.transaction(store, mode); } catch (e) { rej(e); return; }
    const s = t.objectStore(store);
    let result;
    const req = fn(s);
    if (req) req.onsuccess = () => { result = req.result; };
    t.oncomplete = () => res(result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error || new DOMException('Aborted', 'AbortError'));
  });
}

export const metaGet = (k) => run('meta', 'readonly', (s) => s.get(k));
export const metaSet = (k, v) => run('meta', 'readwrite', (s) => s.put(v, k));

// extra: { srcSize, srcMod } = what Drive/the index said about this file when it was saved (used to spot replaced files)
export async function putPinned(fileId, blob, extra = {}) {
  try { await run('audioBlobs', 'readwrite', (s) => s.put({ fileId, blob, size: blob.size, savedAt: Date.now(), srcSize: extra.srcSize || 0, srcMod: extra.srcMod || '', srcMd5: extra.srcMd5 || '' }, fileId)); }
  catch (e) { if (isQuotaError(e)) throw new QuotaError(); throw e; }
}
export const deletePinned = (id) => run('audioBlobs', 'readwrite', (s) => s.delete(id));
export const clearPinned = () => run('audioBlobs', 'readwrite', (s) => s.clear());
// Metadata of every offline copy (no audio is read: only the record fields)
export async function pinnedRecords() {
  const db = await openDb();
  return new Promise((res, rej) => {
    const out = []; const t = db.transaction('audioBlobs', 'readonly');
    const req = t.objectStore('audioBlobs').openCursor();
    req.onsuccess = () => { const c = req.result; if (!c) return; const v = c.value; out.push({ fileId: v.fileId || c.key, size: v.size || 0, srcSize: v.srcSize || 0, srcMod: v.srcMod || '', srcMd5: v.srcMd5 || '', savedAt: v.savedAt || 0 }); c.continue(); };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
export const pinnedIds = () => run('audioBlobs', 'readonly', (s) => s.getAllKeys());
export async function pinnedSize() {
  const all = await run('audioBlobs', 'readonly', (s) => s.getAll());
  return (all || []).reduce((a, r) => a + (r.size || 0), 0);
}

export async function getCached(fileId) {
  const p = await run('audioBlobs', 'readonly', (s) => s.get(fileId));
  if (p && p.blob) return p.blob;
  const l = await run('lruCache', 'readonly', (s) => s.get(fileId));
  if (l && l.blob) {
    run('lruCache', 'readwrite', (s) => s.put({ ...l, lastUsed: Date.now() }, fileId)).catch(() => {});
    return l.blob;
  }
  return null;
}

export async function hasCached(fileId) {
  const [a, b] = await Promise.all([run('audioBlobs', 'readonly', (s) => s.getKey(fileId)), run('lruCache', 'readonly', (s) => s.getKey(fileId))]);
  return a !== undefined || b !== undefined;
}

// Auto-cache limits: up to LRU_MAX songs or LRU_MAX_BYTES, whichever comes first. When the browser
// reports its storage quota, the byte budget is also kept under a quarter of the free space.
export const LRU_MAX = 50;
export const LRU_MAX_BYTES = 250 * 1024 * 1024;
let lruProtected = new Set(); // the playing song and the next queued songs are never evicted
export function protectLru(ids) { lruProtected = new Set((ids || []).filter(Boolean)); }

async function lruByteBudget() {
  let budget = LRU_MAX_BYTES;
  try {
    const est = await storageEstimate();
    if (est && est.quota) {
      const free = Math.max(0, est.quota - (est.usage || 0));
      budget = Math.min(budget, Math.max(40 * 1024 * 1024, free * 0.25 + 0));
    }
  } catch {}
  return budget;
}

export async function putLru(fileId, blob, max = LRU_MAX) {
  try {
    await run('lruCache', 'readwrite', (s) => s.put({ fileId, blob, size: blob.size, lastUsed: Date.now() }, fileId));
  } catch (e) {
    if (isQuotaError(e)) {
      await evictLru(Math.max(0, max - 10), { force: true });
      try { await run('lruCache', 'readwrite', (s) => s.put({ fileId, blob, size: blob.size, lastUsed: Date.now() }, fileId)); } catch { return false; }
    } else throw e;
  }
  await evictLru(max);
  return true;
}

export async function evictLru(max = LRU_MAX, { force = false } = {}) {
  const all = (await run('lruCache', 'readonly', (s) => s.getAll())) || [];
  const budget = force ? Math.floor((await lruByteBudget()) / 2) : await lruByteBudget();
  let count = all.length;
  let bytes = all.reduce((a, r) => a + (r.size || 0), 0);
  if (count <= max && bytes <= budget) return 0;
  all.sort((a, b) => a.lastUsed - b.lastUsed);
  const drop = [];
  for (const r of all) {
    if (count <= max && bytes <= budget) break;
    if (lruProtected.has(r.fileId)) continue;
    drop.push(r); count--; bytes -= r.size || 0;
  }
  if (drop.length) await run('lruCache', 'readwrite', (s) => { for (const r of drop) s.delete(r.fileId); return null; });
  return drop.length;
}

export async function lruInfo() {
  const all = (await run('lruCache', 'readonly', (s) => s.getAll())) || [];
  return { count: all.length, size: all.reduce((a, r) => a + (r.size || 0), 0), ids: all.map((r) => r.fileId) };
}
// Drop auto-cached copies of files that were replaced on Drive
export const deleteLru = (ids) => run('lruCache', 'readwrite', (s) => { for (const id of ids) s.delete(id); return null; });
export const clearLru = () => run('lruCache', 'readwrite', (s) => s.clear());

export async function storageEstimate() {
  try { if (navigator.storage && navigator.storage.estimate) return await navigator.storage.estimate(); } catch {}
  return { usage: 0, quota: 0 };
}
export async function isPersisted() { try { return !!(await navigator.storage?.persisted?.()); } catch { return false; } }
export async function requestPersist() { try { return !!(await navigator.storage?.persist?.()); } catch { return false; } }

// ---------- cover art (small; separate from audio so it never counts against the offline-songs budget) ----------
// artMap: key ('f:'+fileId or 'a:'+artId) -> { hash|null, size, at }   artThumb/artFull: hash -> { hash, blob }
export const artMapAll = async () => {
  const [keys, vals] = await Promise.all([run('artMap', 'readonly', (s) => s.getAllKeys()), run('artMap', 'readonly', (s) => s.getAll())]);
  return (keys || []).map((k, i) => [k, vals[i]]);
};
export const artMapPut = (key, entry) => run('artMap', 'readwrite', (s) => s.put(entry, key));
export const artMapDelete = (keys) => run('artMap', 'readwrite', (s) => { for (const k of keys) s.delete(k); return null; });
export const artThumbAll = () => run('artThumb', 'readonly', (s) => s.getAll());
export const artThumbHas = async (hash) => (await run('artThumb', 'readonly', (s) => s.getKey(hash))) !== undefined;
export const artPut = async (hash, thumb, full) => {
  await run('artThumb', 'readwrite', (s) => s.put({ hash, blob: thumb }, hash));
  if (full) await run('artFull', 'readwrite', (s) => s.put({ hash, blob: full }, hash));
};
export const artFullGet = async (hash) => { const r = await run('artFull', 'readonly', (s) => s.get(hash)); return r ? r.blob : null; };
export async function clearArt() { for (const s of ['artMap', 'artThumb', 'artFull']) await run(s, 'readwrite', (st) => st.clear()); }
