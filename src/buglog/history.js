// "View all tickets": the full ticket history, open and resolved, newest first. Pure: no DOM.
import { statusId } from './model.js';

export const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'resolved', label: 'Resolved' },
];

/** When a ticket was closed: the verification stamp, else the last note, else its last change. */
export function resolvedAtMs(b) {
  if (!b || statusId(b) !== 'resolved') return 0;
  if (b.verifiedAtMs) return b.verifiedAtMs;
  const notes = Array.isArray(b.notes) ? b.notes : [];
  const last = notes[notes.length - 1];
  return (last && (last.atMs || 0)) || b.updatedAtMs || b.createdAtMs || 0;
}

export function historyCounts(bugs) {
  const list = Array.isArray(bugs) ? bugs : [];
  const resolved = list.filter((b) => statusId(b) === 'resolved').length;
  return { all: list.length, open: list.length - resolved, resolved };
}

const hay = (b) => [b.id, b.text, b.summary, b.context && b.context.screen, ...(Array.isArray(b.notes) ? b.notes.map((n) => n && n.text) : [])].filter(Boolean).join(' ').toLowerCase();

/** Every ticket, newest first, narrowed by open/resolved and by words. */
export function historyList(bugs, { filter = 'all', query = '' } = {}) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  return (Array.isArray(bugs) ? bugs : [])
    .filter((b) => b && b.id)
    .filter((b) => filter === 'resolved' ? statusId(b) === 'resolved' : filter === 'open' ? statusId(b) !== 'resolved' : true)
    .filter((b) => { if (!words.length) return true; const h = hay(b); return words.every((w) => h.includes(w)); })
    .slice()
    .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}
