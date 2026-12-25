// Persistent Download Folder selector & explorer using the File System Access API
// (Chrome/Edge desktop, e.g. Windows Surface). Stores the chosen directory handle in
// IndexedDB and defaults to a "MusicMan" subfolder inside the selected folder (such as
// Downloads/MusicMan). Browsers without showDirectoryPicker (such as iOS Safari) fall
// back cleanly to standard browser downloads.
import * as idb from '../storage/idb.js';

export const DEFAULT_SUBFOLDER = 'MusicMan';
const META_KEY = 'downloadFolder';

/** True when the browser supports picking a real folder on disk. */
export function supportsFolderPicker() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/** Compute the subfolder name to use inside a picked folder (avoid MusicMan/MusicMan). */
export function targetSubfolderFor(dirName, preferred = DEFAULT_SUBFOLDER) {
  const cleanDir = String(dirName || '').trim().toLowerCase();
  const cleanSub = String(preferred || '').trim();
  if (!cleanSub || cleanDir === cleanSub.toLowerCase()) return '';
  return cleanSub;
}

/** Human-readable path label such as "Downloads / MusicMan". */
export function folderDisplayLabel(rec) {
  if (!rec || !rec.handle || !rec.handle.name) return '';
  return rec.subfolder ? rec.handle.name + ' / ' + rec.subfolder : rec.handle.name;
}

export async function getSavedFolder() {
  try {
    const rec = await idb.metaGet(META_KEY);
    if (rec && rec.handle && rec.handle.name) return rec;
  } catch {}
  return null;
}

export async function clearDownloadFolder() {
  await idb.metaSet(META_KEY, null);
}

/** Open the native folder picker (starting in Downloads) and save the handle + MusicMan subfolder. */
export async function pickDownloadFolder({ subfolder = DEFAULT_SUBFOLDER } = {}) {
  if (!supportsFolderPicker()) throw new Error('This browser does not support choosing a download folder.');
  const handle = await window.showDirectoryPicker({
    id: 'musicman-downloads',
    mode: 'readwrite',
    startIn: 'downloads',
  });
  const sub = targetSubfolderFor(handle.name, subfolder);
  if (sub) {
    await handle.getDirectoryHandle(sub, { create: true });
  }
  const rec = { handle, subfolder: sub, savedAt: Date.now() };
  await idb.metaSet(META_KEY, rec);
  return { ...rec, label: folderDisplayLabel(rec) };
}

/** Resolve the writable target directory handle (creating MusicMan subfolder if needed). */
export async function resolveTargetDirectory({ requestPermission = true } = {}) {
  const rec = await getSavedFolder();
  if (!rec || !rec.handle) return null;
  const h = rec.handle;
  try {
    let perm = typeof h.queryPermission === 'function' ? await h.queryPermission({ mode: 'readwrite' }) : 'granted';
    if (perm !== 'granted' && requestPermission && typeof h.requestPermission === 'function') {
      perm = await h.requestPermission({ mode: 'readwrite' });
    }
    if (perm !== 'granted') return null;
    const dir = rec.subfolder ? await h.getDirectoryHandle(rec.subfolder, { create: true }) : h;
    return { dir, label: folderDisplayLabel(rec), rec };
  } catch {
    return null;
  }
}

/** Save a Blob directly into the chosen folder (e.g. Downloads/MusicMan). */
export async function saveBlobToFolder(filename, blob) {
  const resolved = await resolveTargetDirectory({ requestPermission: true });
  if (!resolved) return { saved: false, folderLabel: '' };
  const fileHandle = await resolved.dir.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    await writable.write(blob);
  } finally {
    await writable.close();
  }
  return { saved: true, folderLabel: resolved.label };
}

/** List files currently saved inside the chosen download folder. */
export async function listFolderFiles() {
  const resolved = await resolveTargetDirectory({ requestPermission: true });
  if (!resolved) return { label: '', files: [], permissionDenied: true };
  const files = [];
  for await (const entry of resolved.dir.values()) {
    if (entry.kind !== 'file') continue;
    try {
      const f = await entry.getFile();
      files.push({ name: entry.name, size: f.size || 0, lastModified: f.lastModified || 0 });
    } catch {
      files.push({ name: entry.name, size: 0, lastModified: 0 });
    }
  }
  files.sort((a, b) => (b.lastModified - a.lastModified) || a.name.localeCompare(b.name));
  return { label: resolved.label, files, permissionDenied: false };
}
