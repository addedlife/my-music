// Detects downloaded copies that no longer match the Drive file (replaced in place: same fileId, new bytes).
// Clock-free: compares sizes and Drive's modifiedTime string recorded when the copy was saved, never device time.

// rec: { size, srcSize?, srcMod?, srcMd5? } record of an offline copy.  want: { size, modifiedTime, md5? } = what Drive/index says now.
export function isStaleRecord(rec, want, { trustBlobSize = true } = {}) {
  if (!rec || !want) return false;
  const have = rec.srcSize || (trustBlobSize ? rec.size : 0);
  if (want.size && have && have !== want.size) return true;
  if (want.md5 && rec.srcMd5 && rec.srcMd5 !== want.md5) return true; // same size, different bytes (e.g. only the cover changed)
  if (want.modifiedTime && rec.srcMod && rec.srcMod !== want.modifiedTime) return true;
  return false;
}

// records: [{fileId,size,srcSize,srcMod}]; byId: Map fileId -> track; info: Map fileId -> {size, modifiedTime} from Drive
export function computeStale(records, byId, info, opts) {
  const out = [];
  for (const r of records || []) {
    const t = byId.get(r.fileId); if (!t) continue;
    const d = info && info.get(r.fileId);
    const want = { size: (d && d.size) || Number(t.size) || 0, modifiedTime: (d && d.modifiedTime) || '', md5: (d && d.md5) || '' };
    if (isStaleRecord(r, want, opts)) out.push(r.fileId);
  }
  return out;
}

// Quiet background refresh only when it is unlikely to cost mobile data.
export function canAutoRefresh(nav = typeof navigator !== 'undefined' ? navigator : {}) {
  if (nav.onLine === false) return false;
  const c = nav.connection;
  if (c && c.saveData) return false;
  if (c && c.type) return c.type === 'wifi' || c.type === 'ethernet';
  // No Network Information API (desktop browsers, iOS): only auto-refresh on desktop-class devices; phones/tablets refresh when a song is next played.
  const ua = nav.userAgent || '';
  const touchMac = /Macintosh/.test(ua) && (nav.maxTouchPoints || 0) > 1; // iPadOS reports as a Mac
  return !(/Mobi|Android|iPhone|iPad|iPod/.test(ua) || touchMac);
}
