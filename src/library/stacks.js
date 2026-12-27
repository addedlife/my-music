// Group songs that share the same main title into Apple-notification-style stacks.
// Strips parenthetical/bracketed variants (e.g. "(remix up mix dry)", "(Suno v6)", "[0m00s-3m12s]"),
// dash/pipe qualifiers (e.g. " — High Sustained Octave", " - Remix"), trailing version/take numbers,
// and Hebrew nikud/geresh differences so every take and mix stays on its main-title stack.

const TRAILING_PARENS = /\s*(?:\([^()]*\)|\[[^\[\]]*\])\s*$/;
const TRAILING_SEP = /\s+(?:—|–|-|\|)\s+[^—–\-|]+$/;
const TRAILING_QUALIFIER = /\s+(?:(?:remix|up\s*mix|upmaster|master|dry|wet|clean|cover|live|demo|edit|mix|acoustic|instrumental|extended|short|version|ver|take|part|pt)(?:\s+\d+(?:\.\d+)?)?|v\d+(?:\.\d+)?|#\d+)\s*$/i;
const TRAILING_NUMBER = /\s+\d+\s*$/;
const HEBREW_NIKUD = /[\u0591-\u05C7]/g;

export function stackBaseName(title) {
  const raw = String(title || '').trim();
  if (!raw) return '';
  let s = raw;
  let prev;
  do {
    prev = s;
    const noParen = s.replace(TRAILING_PARENS, '').trim();
    if (noParen) s = noParen;
    const noSep = s.replace(TRAILING_SEP, '').trim();
    if (noSep) s = noSep;
    const noQual = s.replace(TRAILING_QUALIFIER, '').trim();
    if (noQual) s = noQual;
    const noNum = s.replace(TRAILING_NUMBER, '').trim();
    if (noNum && /[A-Za-z\u0590-\u05FF]/.test(noNum)) s = noNum;
    s = s.replace(/[\s\-–—:,/|]+$/, '').trim();
  } while (s && s !== prev);
  return s || raw;
}

export function stackKey(title) {
  return stackBaseName(title)
    .replace(HEBREW_NIKUD, '')
    .replace(/['’׳`]/g, "'")
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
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
      rows.push({ kind: 'track', track: t, inStack: false, inStackLast: false, title: t.title, created: t.created, fileId: t.fileId, durationText: t.durationText });
      continue;
    }
    stackCount++;
    const lead = g.tracks[0];
    if (expanded.has(g.key)) {
      rows.push({ kind: 'stack-header', key: g.key, label: g.label, count: g.tracks.length, tracks: g.tracks, title: g.label, created: lead.created, fileId: lead.fileId, durationText: lead.durationText });
      g.tracks.forEach((t, idx) => {
        rows.push({
          kind: 'track',
          track: t,
          inStack: true,
          inStackLast: idx === g.tracks.length - 1,
          stackIndex: idx,
          stackKey: g.key,
          title: t.title,
          created: t.created,
          fileId: t.fileId,
          durationText: t.durationText,
        });
      });
    } else {
      rows.push({ kind: 'stack', key: g.key, label: g.label, count: g.tracks.length, tracks: g.tracks, lead, title: g.label, created: lead.created, fileId: lead.fileId, durationText: lead.durationText });
    }
  }
  return { rows, stackCount };
}
