// Subtle "just added" marker for songs that recently landed in library-extra.json
// (live Suno Studio export, Sync New Files). Freshness comes from the track's own
// added timestamp. Missing or date-only values never count as new, so old extras
// without a time are left unmarked.

export const JUST_ADDED_MS = 5 * 60 * 60 * 1000; // 5 hours, inside the 4–6 hour window
const FUTURE_SKEW_MS = 5 * 60 * 1000;
const EXPLICIT_FIELDS = ['addedAt', 'added', 'exportedAt', 'syncedAt', 'addedTime', 'createdTime'];

/** Parse a track timestamp into epoch ms. Date-only strings return 0 (too coarse for this window). */
export function parseTrackTime(value) {
  if (value == null || value === '') return 0;
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  const s = String(value).trim();
  if (!s) return 0;
  if (/^\d{10,13}$/.test(s)) {
    const n = Number(s);
    return s.length <= 10 ? n * 1000 : n;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return 0;
  // Local "YYYY-MM-DD HH:MM" / "YYYY-MM-DDTHH:MM" used by library-index.json and library-extra.json.
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (m) {
    const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
    const t = d.getTime();
    return Number.isFinite(t) ? t : 0;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

/** Best added-at instant for a library-extra track, or 0 when none is usable. */
export function trackAddedAt(track) {
  if (!track || typeof track !== 'object') return 0;
  for (const key of EXPLICIT_FIELDS) {
    const t = parseTrackTime(track[key]);
    if (t) return t;
  }
  return parseTrackTime(track.created);
}

/**
 * True when this extra-library song arrived in the last few hours and has not been played.
 * extraIds, when given, limits the marker to songs currently in library-extra.json.
 */
export function isJustAdded(track, { now = Date.now(), windowMs = JUST_ADDED_MS, extraIds = null, played = false } = {}) {
  if (!track || !track.fileId || played) return false;
  if (extraIds && !extraIds.has(track.fileId)) return false;
  const at = trackAddedAt(track);
  if (!at) return false;
  const age = now - at;
  return age >= -FUTURE_SKEW_MS && age <= windowMs;
}

export function extraIdSet(extraTracks) {
  return new Set((extraTracks || []).map((t) => t && t.fileId).filter(Boolean));
}
