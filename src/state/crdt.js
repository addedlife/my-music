// Conflict-free player state (player-state.json).
// - Per-device counters per track (max-merge per device, summed for display)
// - Field-level last-writer-wins for rating / liked / notes
// - Playlists with tombstones (compacted 30 days after deletion, never dropped, so a
//   stale device can't bring a deleted playlist back)
// - recentHistory unioned by event id, newest first, capped at 500
export const SCHEMA = 1;
export const HISTORY_CAP = 500;
export const TOMBSTONE_TTL_MS = 30 * 24 * 3600 * 1000;

export function createEmptyState() {
  return { schema: SCHEMA, tracks: {}, playlists: {}, recentHistory: [], updatedAt: 0 };
}

export function ensureTrack(state, id) {
  if (!state.tracks[id]) {
    state.tracks[id] = { byDevice: {}, rating: 0, ratingUpdatedAt: 0, liked: false, likedUpdatedAt: 0, notes: '', notesUpdatedAt: 0 };
  }
  return state.tracks[id];
}

function ensureDevice(t, deviceId) {
  if (!t.byDevice[deviceId]) t.byDevice[deviceId] = { plays: 0, skips: 0, listenSec: 0, lastPlayed: 0 };
  return t.byDevice[deviceId];
}

export function setRating(state, id, rating, now = Date.now()) {
  const t = ensureTrack(state, id);
  t.rating = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  t.ratingUpdatedAt = Math.max(now, (t.ratingUpdatedAt || 0) + 1);
  state.updatedAt = now;
}

export function setLiked(state, id, liked, now = Date.now()) {
  const t = ensureTrack(state, id);
  t.liked = !!liked;
  t.likedUpdatedAt = Math.max(now, (t.likedUpdatedAt || 0) + 1);
  state.updatedAt = now;
}

export function setNotes(state, id, notes, now = Date.now()) {
  const t = ensureTrack(state, id);
  t.notes = String(notes ?? '');
  t.notesUpdatedAt = Math.max(now, (t.notesUpdatedAt || 0) + 1);
  state.updatedAt = now;
}

export function addListen(state, id, deviceId, sec) {
  const s = Number(sec) || 0;
  if (s <= 0) return;
  const d = ensureDevice(ensureTrack(state, id), deviceId);
  d.listenSec = Math.round((d.listenSec + s) * 100) / 100;
}

let evCounter = 0;
export function newEventId(deviceId, at) {
  evCounter = (evCounter + 1) % 1e6;
  return deviceId + ':' + at + ':' + evCounter + ':' + Math.random().toString(36).slice(2, 8);
}

export function recordEvent(state, { trackId, deviceId, type, at = Date.now(), id, listenSec = 0 }) {
  const d = ensureDevice(ensureTrack(state, trackId), deviceId);
  if (type === 'play') { d.plays += 1; d.lastPlayed = Math.max(d.lastPlayed, at); }
  else if (type === 'skip') { d.skips += 1; }
  const ev = { id: id || newEventId(deviceId, at), trackId, deviceId, type, at, listenSec: Math.round(listenSec) };
  state.recentHistory = mergeHistory([ev], state.recentHistory || []);
  state.updatedAt = at;
  return ev;
}

// Raise a history event's listen time (never lowers it). Returns true when it changed.
export function updateEventListen(state, eventId, listenSec) {
  const ev = (state.recentHistory || []).find((e) => e && e.id === eventId);
  const v = Math.round(Number(listenSec) || 0);
  if (!ev || v <= (ev.listenSec || 0)) return false;
  ev.listenSec = v;
  return true;
}

// One-time repair for history written before events kept the whole session's listen time: such an event only
// holds the ~30 s up to the play threshold. For each song, time counted in the per-song totals but missing from
// its history is added to that song's newest play (or skip) event. Running it again finds nothing missing.
export function reconcileHistoryListen(state) {
  const hist = state.recentHistory || [];
  let fixed = 0;
  for (const [trackId, t] of Object.entries(state.tracks || {})) {
    let total = 0;
    for (const d of Object.values((t && t.byDevice) || {})) total += (d && d.listenSec) || 0;
    const evs = hist.filter((e) => e && e.trackId === trackId && (e.type === 'play' || e.type === 'skip'));
    if (!evs.length) continue;
    const inHistory = evs.reduce((a, e) => a + (e.listenSec || 0), 0);
    const missing = Math.round(total - inHistory);
    if (missing < 2) continue; // rounding only
    const newest = evs.filter((e) => e.type === 'play').sort((a, b) => b.at - a.at)[0] || evs.slice().sort((a, b) => b.at - a.at)[0];
    newest.listenSec = Math.round((newest.listenSec || 0) + (total - inHistory));
    fixed++;
  }
  return fixed;
}

export function createPlaylist(state, name, now = Date.now(), id) {
  const pid = id || 'pl_' + now.toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  state.playlists[pid] = { id: pid, name: String(name || 'New Playlist').trim() || 'New Playlist', trackIds: [], createdAt: now, updatedAt: now, deletedAt: 0 };
  state.updatedAt = now;
  return state.playlists[pid];
}

function touchPl(state, p, now) {
  p.updatedAt = Math.max(now, (p.updatedAt || 0) + 1);
  state.updatedAt = now;
}

export function renamePlaylist(state, id, name, now = Date.now()) {
  const p = state.playlists[id];
  if (!p || p.deletedAt) return;
  p.name = String(name || '').trim() || p.name;
  touchPl(state, p, now);
}

export function deletePlaylist(state, id, now = Date.now()) {
  const p = state.playlists[id];
  if (!p) return;
  p.deletedAt = Math.max(now, (p.updatedAt || 0) + 1);
  p.updatedAt = p.deletedAt;
  p.trackIds = [];
  state.updatedAt = now;
}

export function addToPlaylist(state, id, trackIds, now = Date.now()) {
  const p = state.playlists[id];
  if (!p || p.deletedAt) return 0;
  let added = 0;
  for (const t of [].concat(trackIds)) if (!p.trackIds.includes(t)) { p.trackIds.push(t); added++; }
  if (added) touchPl(state, p, now);
  return added;
}

export function removeFromPlaylist(state, id, trackId, now = Date.now()) {
  const p = state.playlists[id];
  if (!p || p.deletedAt) return;
  const before = p.trackIds.length;
  p.trackIds = p.trackIds.filter((t) => t !== trackId);
  if (p.trackIds.length !== before) touchPl(state, p, now);
}

// Old tombstones keep only what the merge needs (id + deletion version): a few bytes each.
export function compactTombstone(p) {
  return { id: p.id, name: '', trackIds: [], createdAt: 0, updatedAt: Math.max(p.updatedAt || 0, p.deletedAt || 0), deletedAt: p.deletedAt };
}

export function movePlaylistTrack(state, id, from, to, now = Date.now()) {
  const p = state.playlists[id];
  if (!p || p.deletedAt) return false;
  const n = p.trackIds.length;
  if (from < 0 || from >= n) return false;
  to = Math.max(0, Math.min(n - 1, to));
  if (from === to) return false;
  const [t] = p.trackIds.splice(from, 1);
  p.trackIds.splice(to, 0, t);
  touchPl(state, p, now);
  return true;
}

export function livePlaylists(state) {
  return Object.values(state.playlists || {})
    .filter((p) => !p.deletedAt)
    .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.name.localeCompare(b.name));
}

function tieBreak(a, b) {
  const sa = JSON.stringify(a ?? null), sb = JSON.stringify(b ?? null);
  return sa >= sb ? a : b;
}

function lww(aVal, aAt, bVal, bAt) {
  aAt = aAt || 0; bAt = bAt || 0;
  if (aAt > bAt) return [aVal, aAt];
  if (bAt > aAt) return [bVal, bAt];
  return [tieBreak(aVal, bVal), aAt];
}

function mergeDevice(a, b) {
  if (!a) return { ...b };
  if (!b) return { ...a };
  return {
    plays: Math.max(a.plays || 0, b.plays || 0),
    skips: Math.max(a.skips || 0, b.skips || 0),
    listenSec: Math.max(a.listenSec || 0, b.listenSec || 0),
    lastPlayed: Math.max(a.lastPlayed || 0, b.lastPlayed || 0),
  };
}

export function mergeTrack(a, b) {
  if (!a) return structuredCloneSafe(b);
  if (!b) return structuredCloneSafe(a);
  const byDevice = {};
  for (const k of new Set([...Object.keys(a.byDevice || {}), ...Object.keys(b.byDevice || {})])) {
    byDevice[k] = mergeDevice((a.byDevice || {})[k], (b.byDevice || {})[k]);
  }
  const [rating, ratingUpdatedAt] = lww(a.rating || 0, a.ratingUpdatedAt, b.rating || 0, b.ratingUpdatedAt);
  const [liked, likedUpdatedAt] = lww(!!a.liked, a.likedUpdatedAt, !!b.liked, b.likedUpdatedAt);
  const [notes, notesUpdatedAt] = lww(a.notes || '', a.notesUpdatedAt, b.notes || '', b.notesUpdatedAt);
  return { byDevice, rating, ratingUpdatedAt, liked, likedUpdatedAt, notes, notesUpdatedAt };
}

function plVersion(p) { return Math.max(p.updatedAt || 0, p.deletedAt || 0); }

export function mergePlaylist(a, b) {
  if (!a) return structuredCloneSafe(b);
  if (!b) return structuredCloneSafe(a);
  const va = plVersion(a), vb = plVersion(b);
  if (va > vb) return structuredCloneSafe(a);
  if (vb > va) return structuredCloneSafe(b);
  if (!!a.deletedAt !== !!b.deletedAt) return structuredCloneSafe(a.deletedAt ? a : b);
  return structuredCloneSafe(tieBreak(a, b));
}

export function mergeHistory(a, b) {
  const map = new Map();
  for (const ev of [...(a || []), ...(b || [])]) {
    if (!ev || !ev.id) continue;
    const prev = map.get(ev.id);
    // Same event seen twice: its listen time only ever grows, so keep the larger value (devices converge).
    if (!prev) map.set(ev.id, ev);
    else if ((ev.listenSec || 0) > (prev.listenSec || 0)) map.set(ev.id, { ...prev, listenSec: ev.listenSec });
  }
  return [...map.values()]
    .sort((x, y) => (y.at || 0) - (x.at || 0) || (x.id < y.id ? 1 : x.id > y.id ? -1 : 0))
    .slice(0, HISTORY_CAP);
}

function structuredCloneSafe(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }

export function mergePlayerState(local, remote, now = Date.now()) {
  const a = local || createEmptyState();
  const b = remote || createEmptyState();
  const out = createEmptyState();
  for (const id of new Set([...Object.keys(a.tracks || {}), ...Object.keys(b.tracks || {})])) {
    out.tracks[id] = mergeTrack((a.tracks || {})[id], (b.tracks || {})[id]);
  }
  for (const id of new Set([...Object.keys(a.playlists || {}), ...Object.keys(b.playlists || {})])) {
    const p = mergePlaylist((a.playlists || {})[id], (b.playlists || {})[id]);
    if (p && p.deletedAt && now - p.deletedAt > TOMBSTONE_TTL_MS) { out.playlists[id] = compactTombstone(p); continue; }
    if (p) out.playlists[id] = p;
  }
  out.recentHistory = mergeHistory(a.recentHistory, b.recentHistory);
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}

export function getTrackStats(t) {
  const s = { plays: 0, skips: 0, listenSec: 0, lastPlayed: 0, rating: 0, liked: false, notes: '' };
  if (!t) return s;
  for (const d of Object.values(t.byDevice || {})) {
    s.plays += d.plays || 0;
    s.skips += d.skips || 0;
    s.listenSec += d.listenSec || 0;
    s.lastPlayed = Math.max(s.lastPlayed, d.lastPlayed || 0);
  }
  s.rating = t.rating || 0;
  s.liked = !!t.liked;
  s.notes = t.notes || '';
  return s;
}

export function isValidState(obj) {
  return !!obj && typeof obj === 'object' && typeof obj.tracks === 'object' && obj.tracks !== null && !Array.isArray(obj.tracks);
}

export function sanitizeState(obj) {
  if (!isValidState(obj)) throw new Error('Not a player-state file');
  const s = createEmptyState();
  for (const [id, t] of Object.entries(obj.tracks)) {
    if (!t || typeof t !== 'object') continue;
    const tt = ensureTrack(s, id);
    for (const [dev, d] of Object.entries(t.byDevice || {})) {
      tt.byDevice[dev] = { plays: +d.plays || 0, skips: +d.skips || 0, listenSec: +d.listenSec || 0, lastPlayed: +d.lastPlayed || 0 };
    }
    tt.rating = Math.max(0, Math.min(5, +t.rating || 0)); tt.ratingUpdatedAt = +t.ratingUpdatedAt || 0;
    tt.liked = !!t.liked; tt.likedUpdatedAt = +t.likedUpdatedAt || 0;
    tt.notes = String(t.notes || ''); tt.notesUpdatedAt = +t.notesUpdatedAt || 0;
  }
  for (const [id, p] of Object.entries(obj.playlists || {})) {
    if (!p || typeof p !== 'object') continue;
    s.playlists[id] = { id, name: String(p.name || 'Playlist'), trackIds: Array.isArray(p.trackIds) ? p.trackIds.map(String) : [], createdAt: +p.createdAt || 0, updatedAt: +p.updatedAt || 0, deletedAt: +p.deletedAt || 0 };
  }
  s.recentHistory = mergeHistory(Array.isArray(obj.recentHistory) ? obj.recentHistory.filter((e) => e && e.id && e.trackId) : [], []);
  s.updatedAt = +obj.updatedAt || 0;
  return s;
}
