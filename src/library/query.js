import { stripNikud, queryTokens, matchesTokens, trackSourceKind } from '../utils/normalize.js';
import { getTrackStats } from '../state/crdt.js';
import { trackAddedAt } from './justAdded.js';

export const SORTS = [
  { id: 'title', label: 'Title' },
  { id: 'newest', label: 'Newest' },
  { id: 'oldest', label: 'Oldest' },
  { id: 'uploaded', label: 'Recently Uploaded' },
  { id: 'rating', label: 'Highest Rated' },
  { id: 'mmRating', label: 'MusicMan’s Rating' },
  { id: 'plays', label: 'Most Played' },
  { id: 'duration', label: 'Duration' },
];

export function librarySortOpts(store) {
  return { driveInfo: store && store.driveInfo, extraTracks: store && store.extraTracks };
}

function extraOrderMap(extraTracks) {
  const order = new Map();
  (extraTracks || []).forEach((t, i) => { if (t && t.fileId) order.set(t.fileId, i); });
  return order;
}

// Recently Uploaded: real upload time first (ISO uploadedAt, other upload fields, Drive createdTime),
// then library-extra.json reverse array order, then the Suno created stamp for older index songs.
function compareRecentlyUploaded(a, b, driveInfo, extraOrder, byTitle) {
  const ua = trackAddedAt(a, driveInfo);
  const ub = trackAddedAt(b, driveInfo);
  if (ua || ub) {
    if (ua && ub && ua !== ub) return ub - ua;
    if (ua && !ub) return -1;
    if (!ua && ub) return 1;
  } else {
    const ea = extraOrder.has(a.fileId) ? extraOrder.get(a.fileId) : -1;
    const eb = extraOrder.has(b.fileId) ? extraOrder.get(b.fileId) : -1;
    if (ea >= 0 || eb >= 0) {
      if (ea >= 0 && eb >= 0 && ea !== eb) return eb - ea;
      if (ea >= 0 && eb < 0) return -1;
      if (ea < 0 && eb >= 0) return 1;
    }
  }
  return String(b.created || '').localeCompare(String(a.created || '')) || byTitle(a, b);
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function defaultFilters() {
  return { model: '', models: [], archive: '', source: '', minRating: 0, mmMinRating: 0, mmLiked: false, unrated: false, unplayed: false, liked: false, offline: false, instrumental: false };
}

export function selectedModels(f) {
  if (!f) return [];
  const arr = Array.isArray(f.models) ? f.models.filter(Boolean) : [];
  if (arr.length) return [...new Set(arr)];
  return f.model ? [f.model] : [];
}

export function toggleModel(models, model) {
  const list = Array.isArray(models) ? models.filter(Boolean) : [];
  if (!model) return [...new Set(list)];
  return list.includes(model) ? list.filter((m) => m !== model) : [...new Set([...list, model])];
}

export function activeFilterCount(f) {
  return (selectedModels(f).length ? 1 : 0) + (f.archive ? 1 : 0) + (f.source ? 1 : 0) + (f.minRating ? 1 : 0) + (f.mmMinRating ? 1 : 0) + (f.mmLiked ? 1 : 0) + (f.unrated ? 1 : 0) + (f.unplayed ? 1 : 0) + (f.liked ? 1 : 0) + (f.offline ? 1 : 0) + (f.instrumental ? 1 : 0);
}

export function filterTracks(tracks, { query = '', filters = defaultFilters(), stateTracks = {}, offlineIds = new Set(), searchIndex = new Map() } = {}) {
  const tokens = queryTokens(query);
  const f = { ...defaultFilters(), ...filters };
  const models = selectedModels(f);
  const modelSet = models.length ? new Set(models) : null;
  return tracks.filter((t) => {
    if (modelSet && !modelSet.has(t.model)) return false;
    if (f.archive && t.archive !== f.archive) return false;
    if (f.source && trackSourceKind(t) !== f.source) return false;
    if (f.instrumental && !t.instrumental) return false;
    if (f.offline && !offlineIds.has(t.fileId)) return false;
    if (f.mmMinRating && (Number(t.mmRating) || 0) < f.mmMinRating) return false;
    if (f.mmLiked && !t.mmLiked) return false;
    if (f.minRating || f.unrated || f.unplayed || f.liked) {
      const s = getTrackStats(stateTracks[t.fileId]);
      if (f.minRating && s.rating < f.minRating) return false;
      if (f.unrated && s.rating > 0) return false; // no star rating yet, played or not
      if (f.unplayed && s.plays > 0) return false;
      if (f.liked && !s.liked) return false;
    }
    if (tokens.length && !matchesTokens(searchIndex.get(t.fileId) || '', tokens)) return false;
    return true;
  });
}

export function sortTracks(tracks, sort, stateTracks = {}, opts = {}) {
  const arr = tracks.slice();
  const st = (t) => getTrackStats(stateTracks[t.fileId]);
  const byTitle = (a, b) => collator.compare(stripNikud(a.title), stripNikud(b.title));
  switch (sort) {
    case 'newest': return arr.sort((a, b) => String(b.created).localeCompare(String(a.created)) || byTitle(a, b));
    case 'oldest': return arr.sort((a, b) => String(a.created).localeCompare(String(b.created)) || byTitle(a, b));
    case 'uploaded': {
      const extraOrder = extraOrderMap(opts.extraTracks);
      return arr.sort((a, b) => compareRecentlyUploaded(a, b, opts.driveInfo, extraOrder, byTitle));
    }
    case 'rating': {
      const m = new Map(arr.map((t) => [t.fileId, st(t)]));
      if (opts && opts.combineMmRatings) {
        const eff = (t) => Math.max(m.get(t.fileId).rating || 0, Number(t.mmRating) || 0);
        const effLike = (t) => ((m.get(t.fileId).liked || t.mmLiked) ? 1 : 0);
        return arr.sort((a, b) => eff(b) - eff(a) || effLike(b) - effLike(a) || m.get(b.fileId).plays - m.get(a.fileId).plays || byTitle(a, b));
      }
      return arr.sort((a, b) => m.get(b.fileId).rating - m.get(a.fileId).rating || m.get(b.fileId).plays - m.get(a.fileId).plays || byTitle(a, b));
    }
    case 'mmRating': {
      return arr.sort((a, b) => (Number(b.mmRating) || 0) - (Number(a.mmRating) || 0) || (b.mmLiked ? 1 : 0) - (a.mmLiked ? 1 : 0) || byTitle(a, b));
    }
    case 'plays': {
      const m = new Map(arr.map((t) => [t.fileId, st(t)]));
      return arr.sort((a, b) => m.get(b.fileId).plays - m.get(a.fileId).plays || m.get(b.fileId).listenSec - m.get(a.fileId).listenSec || byTitle(a, b));
    }
    case 'duration': return arr.sort((a, b) => (b.durationSec || 0) - (a.durationSec || 0) || byTitle(a, b));
    case 'title':
    default: return arr.sort(byTitle);
  }
}

export const SMART_VIEWS = [
  { id: 'top-rated', name: 'Top Rated', desc: 'Rated 4–5★', icon: 'star' },
  { id: 'most-played', name: 'Most Played', desc: 'Your heavy rotation', icon: 'chart' },
  { id: 'recent', name: 'Recently Played', desc: 'Latest listens', icon: 'clock' },
  { id: 'unplayed', name: 'Unplayed', desc: 'Not heard yet', icon: 'sparkle' },
  { id: 'liked', name: 'Liked', desc: 'Hearted songs', icon: 'heart' },
  { id: 'offline', name: 'Offline Ready', desc: 'Saved on this device', icon: 'download' },
];

export function smartViewTracks(id, tracks, state, offlineIds) {
  const S = (t) => getTrackStats(state.tracks[t.fileId]);
  switch (id) {
    case 'top-rated': return sortTracks(tracks.filter((t) => S(t).rating >= 4), 'rating', state.tracks);
    case 'most-played': return sortTracks(tracks.filter((t) => S(t).plays > 0), 'plays', state.tracks).slice(0, 100);
    case 'recent': {
      const byId = new Map(tracks.map((t) => [t.fileId, t]));
      const seen = new Set(); const out = [];
      for (const ev of state.recentHistory || []) {
        if (ev.type !== 'play' || seen.has(ev.trackId) || !byId.has(ev.trackId)) continue;
        seen.add(ev.trackId); out.push(byId.get(ev.trackId));
        if (out.length >= 100) break;
      }
      return out;
    }
    case 'unplayed': return sortTracks(tracks.filter((t) => S(t).plays === 0), 'newest', state.tracks);
    case 'liked': return sortTracks(tracks.filter((t) => S(t).liked), 'title', state.tracks);
    case 'offline': return sortTracks(tracks.filter((t) => offlineIds.has(t.fileId)), 'title', state.tracks);
    default: return [];
  }
}

const STYLE_WORDS = ['pop', 'ballad', 'rock', 'disco', 'acoustic', 'orchestral', 'chassidic', 'hasidic', 'piano', 'guitar', 'edm', 'electronic', 'jazz', 'folk', 'hip hop', 'rap', 'reggae', 'cantorial', 'march', 'lullaby', 'choir', 'a cappella', 'klezmer', 'funk', 'soul', 'country', 'gospel', 'mizrahi', 'dance', 'cinematic', 'strings', 'kumzits', 'wedding', 'children'];

export function styleKeywords(style) {
  const s = String(style || '').toLowerCase();
  const out = [];
  for (const w of STYLE_WORDS) if (new RegExp('\\b' + w + '\\b').test(s)) out.push(w);
  return out;
}
