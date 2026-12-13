// Note thread on a ticket (ported from Shamash buglog-core). A reply is just another note.
//   by      'owner' | 'coder'  (absent = coder: the side that works the ticket)
//   replyTo number             atMs of the note being answered
// Two thread levels, never three. A reply on a RESOLVED ticket reopens it.
export const OWNER = 'owner';
export const CODER = 'coder';
export const noteAuthor = (n) => (n && (n.by === OWNER || n.from === 'reporter') ? OWNER : CODER);
export function noteKey(n) { const ms = n && (n.atMs != null ? n.atMs : n.at); return typeof ms === 'number' && Number.isFinite(ms) ? ms : null; }

export function appendNote(existing, text, { by = CODER, replyTo = null, atMs = Date.now(), verifiedBy = '' } = {}) {
  const prior = Array.isArray(existing) ? existing : [];
  const note = { at: new Date(atMs).toISOString(), atMs, text };
  if (by === OWNER) note.by = OWNER;
  if (verifiedBy) note.verifiedBy = verifiedBy;
  if (typeof replyTo === 'number' && Number.isFinite(replyTo)) note.replyTo = replyTo;
  return [...prior, note];
}

export function threadNotes(notes) {
  const list = Array.isArray(notes) ? notes : [];
  const byKey = new Map();
  for (const n of list) { const k = noteKey(n); if (k != null && !byKey.has(k)) byKey.set(k, n); }
  const roots = []; const slots = new Map();
  const rootFor = (n) => {
    let cur = n; const seen = new Set();
    while (typeof cur.replyTo === 'number' && byKey.has(cur.replyTo)) {
      const k = noteKey(cur); if (k != null && seen.has(k)) break; if (k != null) seen.add(k);
      cur = byKey.get(cur.replyTo);
    }
    return cur;
  };
  for (const n of list) {
    const root = rootFor(n);
    if (root === n) { const e = { note: n, replies: [] }; roots.push(e); const k = noteKey(n); if (k != null) slots.set(k, e); continue; }
    const k = noteKey(root); const e = k != null ? slots.get(k) : null;
    if (e) e.replies.push(n); else roots.push({ note: n, replies: [] });
  }
  return roots;
}
export const awaitingCoder = (bug) => { const l = bug && Array.isArray(bug.notes) ? bug.notes : []; return l.length > 0 && noteAuthor(l[l.length - 1]) === OWNER; };
