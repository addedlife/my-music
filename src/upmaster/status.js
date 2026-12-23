// Per-song Upmaster AI job status tracking (working -> ready -> played),
// stored in localStorage and synced across devices via Drive bug-log.json.
import { sunoSongId } from '../suno/songLink.js';

export const MM_JOBS_KEY = 'dmp:upmasterJobs';

const clean = (s) => String(s == null ? '' : s).trim();
const normTitle = (s) => clean(s).toLowerCase().replace(/\s+/g, ' ');

export function normalizeUpmasterJob(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const status = raw.status === 'ready' ? 'ready' : raw.status === 'working' ? 'working' : '';
  if (!status) return null;
  return {
    status,
    sourceFileId: clean(raw.sourceFileId),
    sourceSunoId: clean(raw.sourceSunoId),
    sourceTitle: clean(raw.sourceTitle),
    sentAtMs: Number(raw.sentAtMs) || 0,
    updatedAtMs: Number(raw.updatedAtMs) || Number(raw.completedAtMs) || Number(raw.sentAtMs) || 0,
    completedAtMs: Number(raw.completedAtMs) || 0,
    playedAtMs: Number(raw.playedAtMs) || 0,
    newTitle: clean(raw.newTitle),
    newFileId: clean(raw.newFileId),
    newSunoId: clean(raw.newSunoId),
    newSunoUrl: clean(raw.newSunoUrl),
  };
}

export function normalizeUpmasterJobsMap(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const key = clean(k);
    if (!key) continue;
    const job = normalizeUpmasterJob(v);
    if (job) out[key] = job;
  }
  return out;
}

export function mergeUpmasterJob(a, b) {
  const x = normalizeUpmasterJob(a);
  const y = normalizeUpmasterJob(b);
  if (!x) return y;
  if (!y) return x;
  const [win, lose] = y.updatedAtMs > x.updatedAtMs ? [y, x] : [x, y];
  const merged = {
    ...lose,
    ...win,
    sourceFileId: win.sourceFileId || lose.sourceFileId,
    sourceSunoId: win.sourceSunoId || lose.sourceSunoId,
    sourceTitle: win.sourceTitle || lose.sourceTitle,
    sentAtMs: Math.max(x.sentAtMs, y.sentAtMs),
  };
  if (merged.status === 'working') {
    // A brand-new upmaster run resets completed/played until it finishes again.
    if (win.sentAtMs > lose.completedAtMs) {
      merged.completedAtMs = 0;
      merged.playedAtMs = 0;
    }
  } else if (merged.status === 'ready') {
    merged.completedAtMs = Math.max(x.completedAtMs, y.completedAtMs);
    const maxPlayed = Math.max(x.playedAtMs, y.playedAtMs);
    merged.playedAtMs = maxPlayed >= merged.completedAtMs ? maxPlayed : (win.playedAtMs || lose.playedAtMs || 0);
    merged.newTitle = win.newTitle || lose.newTitle;
    merged.newFileId = win.newFileId || lose.newFileId;
    merged.newSunoId = win.newSunoId || lose.newSunoId;
    merged.newSunoUrl = win.newSunoUrl || lose.newSunoUrl;
  }
  return merged;
}

export function mergeUpmasterJobs(a, b) {
  const x = normalizeUpmasterJobsMap(a);
  const y = normalizeUpmasterJobsMap(b);
  const out = { ...x };
  for (const [k, v] of Object.entries(y)) {
    out[k] = out[k] ? mergeUpmasterJob(out[k], v) : v;
  }
  return out;
}

export function getUpmasterJobs(storage = globalThis.localStorage) {
  try { return normalizeUpmasterJobsMap(JSON.parse(storage.getItem(MM_JOBS_KEY) || '{}')); } catch { return {}; }
}

export function applyUpmasterJobs(jobs, storage = globalThis.localStorage) {
  const norm = normalizeUpmasterJobsMap(jobs);
  try { storage.setItem(MM_JOBS_KEY, JSON.stringify(norm)); } catch {}
  return norm;
}

export function upmasterJobKeyForTrack(track) {
  if (!track || typeof track !== 'object') return '';
  return clean(track.fileId) || sunoSongId(track) || normTitle(track.title);
}

export function getUpmasterJobForTrack(track, jobs = getUpmasterJobs()) {
  if (!track || !jobs || typeof jobs !== 'object') return null;
  const fid = clean(track.fileId);
  if (fid && jobs[fid]) return { key: fid, job: jobs[fid] };
  const sid = sunoSongId(track);
  if (sid && jobs[sid]) return { key: sid, job: jobs[sid] };
  const tnorm = normTitle(track.title);
  for (const [k, job] of Object.entries(jobs)) {
    if (!job) continue;
    if (fid && job.sourceFileId && job.sourceFileId === fid) return { key: k, job };
    if (sid && job.sourceSunoId && job.sourceSunoId === sid) return { key: k, job };
    if (tnorm && job.sourceTitle && normTitle(job.sourceTitle) === tnorm) return { key: k, job };
  }
  return null;
}

/**
 * Visual state for a song row / Now Playing button:
 * - 'working': pulsing glow fade while MusicManager is working on it
 * - 'ready': finished & not yet played -> bright green icon + green dot next to song
 * - 'ready-played': finished & already played -> bright green icon (no green dot)
 * - 'idle': default sparkle icon
 */
export function upmasterVisualState(track, jobs = getUpmasterJobs()) {
  const hit = getUpmasterJobForTrack(track, jobs);
  if (!hit || !hit.job) return 'idle';
  if (hit.job.status === 'working') return 'working';
  if (hit.job.status === 'ready') return hit.job.playedAtMs > 0 ? 'ready-played' : 'ready';
  return 'idle';
}

export function hasWorkingUpmasterJobs(jobs = getUpmasterJobs()) {
  return Object.values(jobs || {}).some((j) => j && j.status === 'working');
}

export function markUpmasterWorking(track, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const key = upmasterJobKeyForTrack(track);
  if (!key) return null;
  const jobs = getUpmasterJobs(storage);
  const entry = {
    status: 'working',
    sourceFileId: clean(track.fileId),
    sourceSunoId: sunoSongId(track),
    sourceTitle: clean(track.title),
    sentAtMs: now,
    updatedAtMs: now,
    completedAtMs: 0,
    playedAtMs: 0,
    newTitle: '',
    newFileId: '',
    newSunoId: '',
    newSunoUrl: '',
  };
  jobs[key] = entry;
  applyUpmasterJobs(jobs, storage);
  return { key, job: entry };
}

export function markUpmasterReady(trackOrKey, result = {}, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const key = typeof trackOrKey === 'string' ? clean(trackOrKey) : upmasterJobKeyForTrack(trackOrKey);
  if (!key) return null;
  const jobs = getUpmasterJobs(storage);
  const prev = jobs[key] || {};
  const entry = normalizeUpmasterJob({
    ...prev,
    status: 'ready',
    sourceFileId: prev.sourceFileId || (typeof trackOrKey === 'object' ? clean(trackOrKey.fileId) : ''),
    sourceSunoId: prev.sourceSunoId || (typeof trackOrKey === 'object' ? sunoSongId(trackOrKey) : ''),
    sourceTitle: prev.sourceTitle || (typeof trackOrKey === 'object' ? clean(trackOrKey.title) : ''),
    completedAtMs: now,
    updatedAtMs: now,
    playedAtMs: 0,
    newTitle: clean(result.newTitle || prev.newTitle),
    newFileId: clean(result.newFileId || prev.newFileId),
    newSunoId: clean(result.newSunoId || prev.newSunoId),
    newSunoUrl: clean(result.newSunoUrl || prev.newSunoUrl),
  });
  jobs[key] = entry;
  applyUpmasterJobs(jobs, storage);
  return { key, job: entry };
}

export function markUpmasterPlayed(jobKey, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  const key = clean(jobKey);
  if (!key) return false;
  const jobs = getUpmasterJobs(storage);
  const cur = jobs[key];
  if (!cur || cur.status !== 'ready') return false;
  if (cur.playedAtMs > 0) return false;
  jobs[key] = { ...cur, playedAtMs: now, updatedAtMs: Math.max(cur.updatedAtMs || 0, now) };
  applyUpmasterJobs(jobs, storage);
  return true;
}

export function findUploadedUpmasterTrack(job, tracks = [], byId = null) {
  if (!job || typeof job !== 'object') return null;
  if (job.newFileId) {
    if (byId && typeof byId.get === 'function') {
      const hit = byId.get(job.newFileId);
      if (hit) return hit;
    }
    const hit = tracks.find((t) => t && t.fileId === job.newFileId);
    if (hit) return hit;
  }
  if (job.newSunoId) {
    const hit = tracks.find((t) => t && t.fileId !== job.sourceFileId && sunoSongId(t) === job.newSunoId);
    if (hit) return hit;
  }
  if (job.newTitle) {
    const wanted = normTitle(job.newTitle);
    const hit = tracks.find((t) => t && t.fileId !== job.sourceFileId && normTitle(t.title) === wanted);
    if (hit) return hit;
  }
  return null;
}

export function markUpmasterPlayedIfMatchesTrack(track, { storage = globalThis.localStorage, now = Date.now() } = {}) {
  if (!track || typeof track !== 'object') return false;
  const jobs = getUpmasterJobs(storage);
  const fid = clean(track.fileId);
  const sid = sunoSongId(track);
  const tnorm = normTitle(track.title);
  let changed = false;
  for (const [k, job] of Object.entries(jobs)) {
    if (!job || job.status !== 'ready' || job.playedAtMs > 0) continue;
    if (fid && job.sourceFileId && fid === job.sourceFileId) continue;
    const match = (fid && job.newFileId && fid === job.newFileId)
      || (sid && job.newSunoId && sid === job.newSunoId)
      || (tnorm && job.newTitle && normTitle(job.newTitle) === tnorm);
    if (match) {
      jobs[k] = { ...job, playedAtMs: now, updatedAtMs: Math.max(job.updatedAtMs || 0, now) };
      changed = true;
    }
  }
  if (changed) applyUpmasterJobs(jobs, storage);
  return changed;
}
