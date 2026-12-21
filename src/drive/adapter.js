// DriveAdapter contract shared by GoogleDriveAdapter and MockDriveAdapter.
// kind, isConfigured(), hasValidToken(), connect({prompt}), disconnect(),
// getIndexMeta() -> {id, modifiedTime, md5Checksum} | null, downloadJson(id),
// fetchAudio(fileId, signal) -> Blob, listMp3Files() -> [{id,name,size,createdTime}],
// getStateMeta() -> {id, modifiedTime} | null, readState(id), writeState(state, id) -> {id, modifiedTime}
// getExtraMeta(), readExtra(id), writeExtra({tracks, deleted}, id): app-owned library-extra.json
// (songs found by Sync New Files, plus deletion tombstones), trashFile(fileId) -> move a song file to Drive trash
// getExporterStatusMeta(), readExporterStatus(id), getExporterCommandMeta(), writeExporterCommand(obj, id):
// Suno exporter heartbeat + command files in the same Drive folder as library-extra.json
export class AuthRequiredError extends Error { constructor(msg) { super(msg || 'Reconnect Google Drive'); this.name = 'AuthRequiredError'; } }
export class EditAccessError extends Error { constructor(msg) { super(msg || 'Allow editing to save changes into your Drive files'); this.name = 'EditAccessError'; } }
export class DriveError extends Error { constructor(status, msg) { super(msg || 'Drive error ' + status); this.name = 'DriveError'; this.status = status; } }

export function abortableSleep(ms, signal) {
  return new Promise((res, rej) => {
    if (signal && signal.aborted) { rej(new DOMException('Aborted', 'AbortError')); return; }
    const t = setTimeout(res, ms);
    signal && signal.addEventListener('abort', () => { clearTimeout(t); rej(new DOMException('Aborted', 'AbortError')); }, { once: true });
  });
}

export function backoffDelay(attempt, base = 500, cap = 16000) {
  return Math.min(cap, base * 2 ** attempt) * (0.75 + Math.random() * 0.5);
}

export function titleFromFilename(name) {
  return String(name || '').replace(/\.[a-z0-9]{2,4}$/i, '').replace(/^\d+_\d+\s*-\s*/, '').trim() || 'Untitled';
}

// Deletion tombstones: [{ fileId, at }] in library-extra.json (and idb meta 'deletedIds' on each
// device). A tombstoned song is filtered out of the index, the extra list and Sync New Files, so a
// deleted song cannot come back from a stale index or another device that has not caught up.
export function mergeDeleted(local, remote) {
  const byId = new Map();
  for (const d of [...(local || []), ...(remote || [])]) {
    if (!d || !d.fileId) continue;
    const at = Number(d.at) || 0;
    const prev = byId.get(d.fileId);
    if (!prev || at > prev.at) byId.set(d.fileId, { fileId: d.fileId, at });
  }
  return [...byId.values()].sort((a, b) => a.at - b.at || String(a.fileId).localeCompare(String(b.fileId)));
}
export const deletedIdSet = (deleted) => new Set((deleted || []).map((d) => d && d.fileId).filter(Boolean));
export function filterDeletedTracks(tracks, deleted) {
  const ids = deleted instanceof Set ? deleted : deletedIdSet(deleted);
  return (tracks || []).filter((t) => t && t.fileId && !ids.has(t.fileId));
}

// How much real metadata an extra entry carries. A Sync New Files stub (trackFromDriveFile) scores 0:
// no lyrics, style, model, songId or duration. A Suno / SongGenerator entry with full metadata scores high.
export function extraRichness(t) {
  if (!t) return 0;
  let n = 0;
  if (t.lyrics) n += 2;
  if (t.style) n += 1;
  if (t.model) n += 1;
  if (t.songId) n += 1;
  if (Number(t.durationSec) > 0) n += 1;
  return n;
}

// Fill blank fields of the kept entry from the other one, so nothing known is lost either way.
function fillBlanks(keep, other) {
  const out = { ...keep };
  for (const [k, v] of Object.entries(other || {})) {
    const cur = out[k];
    const blank = cur === undefined || cur === null || cur === '' || (k === 'durationSec' && !Number(cur));
    if (blank && v !== undefined && v !== null && v !== '') out[k] = v;
  }
  if (!out.durationText && Number(out.durationSec) > 0) {
    const d = Math.round(Number(out.durationSec));
    out.durationText = Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0');
  }
  return out;
}

// Merge the app-owned supplement into the local extra list: union by fileId,
// dropping anything the main library-index.json already has, and anything deleted.
// When both sides have the same song, the richer entry wins, so a blank filename stub
// never hides a fully described Suno entry. On equal richness, prefer says which side
// is newer: 'remote' when pulling (metadata edits in library-extra.json reach this device),
// 'local' when pushing (this device's own edits are kept).
export function mergeExtraTracks(local, remote, indexIds = new Set(), deletedIds = new Set(), { prefer = 'local' } = {}) {
  const byId = new Map(); const order = [];
  const add = (t, side) => {
    if (!t || !t.fileId || indexIds.has(t.fileId) || deletedIds.has(t.fileId)) return;
    const prev = byId.get(t.fileId);
    if (!prev) { byId.set(t.fileId, { t, side }); order.push(t.fileId); return; }
    if (prev.t === t) return;
    const rp = extraRichness(prev.t), rt = extraRichness(t);
    let keep, drop;
    if (rt > rp) { keep = t; drop = prev.t; }
    else if (rp > rt) { keep = prev.t; drop = t; }
    else if (side === prefer) { keep = t; drop = prev.t; }
    else { keep = prev.t; drop = t; }
    byId.set(t.fileId, { t: fillBlanks(keep, drop), side: keep === t ? side : prev.side });
  };
  for (const t of local || []) add(t, 'local');
  for (const t of remote || []) add(t, 'remote');
  return order.map((id) => byId.get(id).t);
}

// True when two extra lists differ in any song or any field (not just additions and removals).
export function extraTracksDiffer(a, b) {
  a = a || []; b = b || [];
  if (a.length !== b.length) return true;
  const stable = (t) => JSON.stringify(Object.keys(t || {}).sort().map((k) => [k, t[k]]));
  return a.some((t, i) => !b[i] || t.fileId !== b[i].fileId || stable(t) !== stable(b[i]));
}

export function trackFromDriveFile(file) {
  const c = file.createdTime ? new Date(file.createdTime) : null;
  const pad = (n) => String(n).padStart(2, '0');
  const created = c ? c.getFullYear() + '-' + pad(c.getMonth() + 1) + '-' + pad(c.getDate()) + ' ' + pad(c.getHours()) + ':' + pad(c.getMinutes()) : '';
  return { fileId: file.id, songId: '', title: titleFromFilename(file.name), created, addedAt: file.createdTime || '', durationSec: 0, durationText: '', model: '', style: '', lyrics: '', instrumental: false, archive: 'New', filename: file.name, size: Number(file.size) || 0, addedFromDrive: true };
}
