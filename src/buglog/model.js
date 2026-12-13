// Bug-log vocabulary, ported from the Shamash buglog design (types, statuses, filters,
// truncation, relative time, sequence numbers). Pure: no DOM, no network.
// Type ids match Shamash ("bug" / "idea") so a ticket reads the same in both logs.
export const TYPES = [
  { id: 'bug', label: 'Bug', icon: 'bug' },
  { id: 'idea', label: 'Improvement', icon: 'bulb' },
];
export const STATUSES = [
  { id: 'unresolved', label: 'Unresolved' },
  { id: 'paused', label: 'Paused' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'future', label: 'Future update' },
];
export const VERIFICATIONS = [
  { id: 'runtime', label: 'Ran it', blurb: 'I reproduced it and watched it disappear in the running app.' },
  { id: 'test', label: 'Test', blurb: 'A test now fails if it comes back.' },
  { id: 'static', label: 'Read code', blurb: 'Reasoned from the code; not run.' },
  { id: 'unverified', label: 'Unverified', blurb: 'Changed something plausible; could not check.' },
];
export const typeOf = (id) => TYPES.find((t) => t.id === id) || TYPES[0];
export const statusOf = (id) => STATUSES.find((s) => s.id === id) || STATUSES[0];
export const statusId = (b) => (b && b.status) || 'unresolved';

export const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'unresolved', label: 'Unresolved' },
  { id: 'paused', label: 'Paused' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'future', label: 'Future' },
  { id: 'bug', label: 'Bugs' },
  { id: 'idea', label: 'Improvements' },
];
export function matchesFilter(bug, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'bug' || filter === 'idea') return (bug && bug.type) === filter;
  return statusId(bug) === filter;
}

export const TRUNCATE_AT = 240;
const oneLine = (t = '') => String(t).trim().replace(/\s+/g, ' ');
export function truncate(text = '') {
  const t = oneLine(text);
  if (t.length <= TRUNCATE_AT) return t;
  const stop = t.slice(0, TRUNCATE_AT).lastIndexOf('. ');
  return stop > 30 ? t.slice(0, stop + 1) : t.slice(0, TRUNCATE_AT - 3) + '…';
}
export const displayText = (bug) => { const t = oneLine((bug && bug.text) || ''); return t.length <= TRUNCATE_AT ? t : (bug.summary || truncate(t)); };

export function formatRel(ms, now = Date.now()) {
  if (!ms) return '';
  const d = now - ms;
  if (d < 60000) return 'just now';
  if (d < 3600000) return Math.floor(d / 60000) + 'm ago';
  if (d < 86400000) return Math.floor(d / 3600000) + 'h ago';
  if (d < 604800000) return Math.floor(d / 86400000) + 'd ago';
  return new Date(ms).toLocaleDateString();
}

// Two numbers per ticket over the WHOLE log (newest first): all = place in history, open = place in the unresolved queue.
export function sequenceNumbers(bugs) {
  const map = new Map(); const list = Array.isArray(bugs) ? bugs : []; let open = 0;
  list.forEach((b, i) => map.set(b.id, { all: list.length - i, open: statusId(b) === 'unresolved' ? ++open : null }));
  return map;
}
