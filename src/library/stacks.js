// Group songs that share the same base name into Apple-notification-style stacks.
// Strips trailing take/version numbers like " (2)", " (48)", " [3]" and optional " (Suno v6)".

export function stackBaseName(title) {
  const raw = String(title || '').trim();
  if (!raw) return '';
  let s = raw;
  let prev;
  do {
    prev = s;
    s = s.replace(/\s*\(Suno\s+v[^)]+\)\s*$/i, '');
    s = s.replace(/\s*[(\[](?:take\s*)?\d+[)\]]\s*$/i, '');
    s = s.trim();
  } while (s && s !== prev);
  return s || raw;
}

export function stackKey(title) {
  return stackBaseName(title).toLowerCase().replace(/\s+/g, ' ').trim();
}

export function buildStackedRows(tracks, expandedKeys = new Set()) {
  const expanded = expandedKeys instanceof Set ? expandedKeys : new Set(expandedKeys || []);
  const groups = [];
  const byKey = new Map();
  for (const t of tracks || []) {
    const label = stackBaseName(t.title);
    const key = stackKey(t.title) || ('id:' + t.fileId);
    let g = byKey.get(key);
    if (!g) {
      g = { key, label: label || t.title || 'Untitled', tracks: [] };
      byKey.set(key, g);
      groups.push(g);
    }
    g.tracks.push(t);
  }
  const rows = [];
  let stackCount = 0;
  for (const g of groups) {
    if (g.tracks.length === 1) {
      const t = g.tracks[0];
      rows.push({ kind: 'track', track: t, inStack: false, title: t.title, created: t.created, fileId: t.fileId, durationText: t.durationText });
      continue;
    }
    stackCount++;
    const lead = g.tracks[0];
    if (expanded.has(g.key)) {
      rows.push({ kind: 'stack-header', key: g.key, label: g.label, count: g.tracks.length, tracks: g.tracks, title: g.label, created: lead.created, fileId: lead.fileId, durationText: lead.durationText });
      for (const t of g.tracks) {
        rows.push({ kind: 'track', track: t, inStack: true, stackKey: g.key, title: t.title, created: t.created, fileId: t.fileId, durationText: t.durationText });
      }
    } else {
      rows.push({ kind: 'stack', key: g.key, label: g.label, count: g.tracks.length, tracks: g.tracks, lead, title: g.label, created: lead.created, fileId: lead.fileId, durationText: lead.durationText });
    }
  }
  return { rows, stackCount };
}
