// Listening metrics, computed from the synced player state (per-track counters + recent play/skip history).
// Pure functions: no DOM, so they are unit-tested in Node.
import { getTrackStats, HISTORY_CAP } from '../state/crdt.js';

const DAY = 24 * 3600 * 1000;
const startOfDay = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function listeningMetrics({ tracks, state, now = Date.now() }) {
  const byId = new Map(tracks.map((t) => [t.fileId, t]));
  const per = tracks.map((t) => ({ t, s: getTrackStats(state.tracks[t.fileId]) }));
  const sBy = new Map(per.map((x) => [x.t.fileId, x.s]));

  const played = per.filter((x) => x.s.plays > 0).sort((a, b) => b.s.plays - a.s.plays || b.s.listenSec - a.s.listenSec || b.s.lastPlayed - a.s.lastPlayed);
  const skipped = per.filter((x) => x.s.skips > 0)
    .map((x) => ({ ...x, rate: x.s.skips / (x.s.plays + x.s.skips) }))
    .sort((a, b) => b.s.skips - a.s.skips || b.rate - a.rate);
  const neverPlayed = per.filter((x) => x.s.plays === 0);
  const topRated = per.filter((x) => x.s.rating >= 4).sort((a, b) => b.s.rating - a.s.rating || b.s.plays - a.s.plays);
  const unrated = per.filter((x) => x.s.rating === 0);

  const hist = (state.recentHistory || []).filter((e) => e && (e.type === 'play' || e.type === 'skip'));
  const t7 = now - 7 * DAY, t14 = now - 14 * DAY, t30 = now - 30 * DAY;
  const oldest = hist.length ? hist[hist.length - 1].at : now;
  const truncated = hist.length >= HISTORY_CAP && oldest > t30; // history is capped, so the 30-day window may start later
  let w = 0, pw = 0, m = 0, plays7 = 0, skips7 = 0, plays30 = 0;
  const risingMap = new Map();
  for (const e of hist) {
    const sec = e.listenSec || 0;
    if (e.at >= t7) { w += sec; if (e.type === 'play') { plays7++; risingMap.set(e.trackId, (risingMap.get(e.trackId) || 0) + 1); } else skips7++; }
    else if (e.at >= t14) pw += sec;
    if (e.at >= t30) { m += sec; if (e.type === 'play') plays30++; }
  }
  const rising = [...risingMap.entries()].filter(([id]) => byId.has(id)).map(([id, n]) => ({ t: byId.get(id), s: sBy.get(id), n }))
    .sort((a, b) => b.n - a.n || b.s.lastPlayed - a.s.lastPlayed);
  // 14 local days, oldest first, minutes listened per day
  const today = startOfDay(now);
  const days = Array.from({ length: 14 }, (_, i) => ({ start: today - (13 - i) * DAY, sec: 0 }));
  for (const e of hist) { const i = Math.floor((startOfDay(e.at) - days[0].start) / DAY); if (i >= 0 && i < 14) days[i].sec += e.listenSec || 0; }
  // last-listened order, one row per song
  const seen = new Set(); const recent = [];
  for (const e of hist) { if (e.type !== 'play' || seen.has(e.trackId) || !byId.has(e.trackId)) continue; seen.add(e.trackId); recent.push({ t: byId.get(e.trackId), s: sBy.get(e.trackId), at: e.at }); }

  const plays = per.reduce((a, x) => a + x.s.plays, 0), skips = per.reduce((a, x) => a + x.s.skips, 0);
  return {
    per, played, skipped, neverPlayed, topRated, unrated, rising, recent, days,
    week: { sec: w, prevSec: pw, plays: plays7, skips: skips7, delta: pw > 0 ? (w - pw) / pw : null },
    month: { sec: m, plays: plays30, truncated, since: truncated ? oldest : t30 },
    skipRate: plays + skips ? skips / (plays + skips) : 0, plays, skips,
  };
}
