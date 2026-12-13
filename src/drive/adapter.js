// DriveAdapter contract shared by GoogleDriveAdapter and MockDriveAdapter.
// kind, isConfigured(), hasValidToken(), connect({prompt}), disconnect(),
// getIndexMeta() -> {id, modifiedTime, md5Checksum} | null, downloadJson(id),
// fetchAudio(fileId, signal) -> Blob, listMp3Files() -> [{id,name,size,createdTime}],
// getStateMeta() -> {id, modifiedTime} | null, readState(id), writeState(state, id) -> {id, modifiedTime}
// getExtraMeta(), readExtra(id), writeExtra({tracks}, id): app-owned library-extra.json (songs found by Sync New Files)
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

// Merge the app-owned supplement into the local extra list: union by fileId,
// dropping anything the main library-index.json already has.
export function mergeExtraTracks(local, remote, indexIds = new Set()) {
  const out = []; const seen = new Set();
  for (const t of [...(local || []), ...(remote || [])]) {
    if (!t || !t.fileId || seen.has(t.fileId) || indexIds.has(t.fileId)) continue;
    seen.add(t.fileId); out.push(t);
  }
  return out;
}

export function trackFromDriveFile(file) {
  const c = file.createdTime ? new Date(file.createdTime) : null;
  const pad = (n) => String(n).padStart(2, '0');
  const created = c ? c.getFullYear() + '-' + pad(c.getMonth() + 1) + '-' + pad(c.getDate()) + ' ' + pad(c.getHours()) + ':' + pad(c.getMinutes()) : '';
  return { fileId: file.id, songId: '', title: titleFromFilename(file.name), created, durationSec: 0, durationText: '', model: '', style: '', lyrics: '', instrumental: false, archive: 'New', filename: file.name, size: Number(file.size) || 0, addedFromDrive: true };
}
