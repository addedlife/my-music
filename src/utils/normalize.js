// Text helpers: Hebrew nikud stripping, search normalization, formatting, escaping.
const NIKUD_RE = /[\u0591-\u05C7]/g;
const MAQAF_RE = /\u05BE/g; // Hebrew hyphen: treat as a word break before stripping
const COMBINING_RE = /[\u0300-\u036f]/g;
const QUOTES_RE = /[\u05F3\u05F4'"`\u2018\u2019\u201C\u201D]/g;

export function stripNikud(s) {
  return String(s ?? '').replace(MAQAF_RE, ' ').normalize('NFKD').replace(NIKUD_RE, '').normalize('NFC');
}

export function normalizeText(s) {
  return stripNikud(s)
    .normalize('NFKD')
    .replace(COMBINING_RE, '')
    .replace(QUOTES_RE, '')
    .toLowerCase()
    .replace(/[\s\u00A0]+/g, ' ')
    .trim();
}

export function buildSearchString(track) {
  if (!track) return '';
  return normalizeText([track.title, track.style, track.lyrics, track.model, track.archive].filter(Boolean).join(' \n '));
}

export function queryTokens(query) {
  return normalizeText(query).split(' ').filter(Boolean);
}

export function matchesTokens(searchString, tokens) {
  if (!tokens || tokens.length === 0) return true;
  for (const t of tokens) if (!searchString.includes(t)) return false;
  return true;
}

export function matchesQuery(searchString, query) {
  return matchesTokens(searchString, queryTokens(query));
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? h + ':' + pad(m) + ':' + pad(r) : m + ':' + pad(r);
}

export function parseDuration(text) {
  if (text == null || text === '') return 0;
  const parts = String(text).trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export function formatLongDuration(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return h + 'h ' + m + 'm';
  if (m > 0) return m + 'm';
  return s + 's';
}

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
}

export function isSectionHeader(line) {
  return /^\s*\[[^\]]+\]\s*$/.test(line || '');
}

/**
 * Some Suno exports carry no model version: their tag says SUNO_MODEL "unknown", the file name ends in a bare
 * "(Suno)", and the library records "Suno unknown (chirp)". When the title or file name does name the version,
 * like "(Suno v6-mini)", that version is used. Otherwise the song is labelled "Suno (version not recorded)",
 * never a guessed version. Any other model is returned unchanged.
 */
export const SUNO_VERSION_NOT_RECORDED = 'Suno (version not recorded)';

export function isUnknownModel(model) {
  return /^(?:suno\s+)?unknown\b/i.test(String(model || '').trim());
}

export function sunoVersionFromName(...names) {
  for (const n of names) {
    const m = /\(\s*suno\s+v?\s*(\d+(?:\.\d+)?(?:\s*[-+]\s*[a-z0-9]+|\+)?)\s*\)\s*(?:\.[a-z0-9]{2,4})?\s*$/i.exec(String(n || ''));
    if (m) return 'Suno ' + m[1].replace(/\s+/g, '').toLowerCase();
  }
  return '';
}

export function resolveModel(track) {
  const t = track || {};
  const model = String(t.model || '').trim();
  if (!isUnknownModel(model)) return model;
  return sunoVersionFromName(t.title, t.filename) || SUNO_VERSION_NOT_RECORDED;
}

/**
 * Splits a library "Model" string such as "Suno 4.5 (chirp-auk / SG Fusion)" into what it says.
 *   name    "Suno 4.5"                       the model people know it by
 *   engine  "chirp-auk"                      the provider's own build name, when there is one
 *   via     "SG Fusion"                      the SongGenerator path, when the string names one
 *   label   "Suno 4.5 (chirp-auk, via SG Fusion)" what Now Playing shows, on one line
 *                                            (no engine name: "Suno 4.5 (via SG Fusion)")
 * A parenthesis that is not a SongGenerator path (the demo library's "(demo)") stays as written.
 */
export function modelInfo(model) {
  const raw = String(model || '').trim();
  if (!raw) return { raw: '', name: '', engine: '', via: '', label: '' };
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(raw);
  if (!m || !m[1]) return { raw, name: raw, engine: '', via: '', label: raw };
  const parts = m[2].split('/').map((p) => p.trim()).filter(Boolean);
  const isSg = (p) => /^SG\b/i.test(p) || /song\s*generator/i.test(p);
  const sg = parts.find(isSg);
  if (!sg) return { raw, name: raw, engine: '', via: '', label: raw };
  const via = sg.replace(/^SG(?:\.io)?\b\s*/i, 'SG ').replace(/^song\s*generator(?:\.io)?\b\s*/i, 'SG ').trim();
  const engine = parts.filter((p) => p !== sg).join(' / ');
  return { raw, name: m[1], engine, via, label: m[1] + ' (' + (engine ? engine + ', ' : '') + 'via ' + via + ')' };
}

/** What Now Playing says about where a song came from, with a plain fallback for songs that carry no model. */
export function sourceInfo(track) {
  const t = track || {};
  const mi = modelInfo(t.model);
  if (mi.label) return { known: true, label: mi.label, engine: mi.engine };
  if (t.addedFromDrive) return { known: false, label: 'Added from Drive, model not recorded', engine: '' };
  return { known: false, label: 'Model not recorded', engine: '' };
}

/** The short source form for list rows: "Suno 4.5 (via SG Fusion)", with no engine name. Any other model keeps today's short form. */
export function rowSource(model) {
  const mi = modelInfo(model);
  if (mi.via) return mi.name + ' (via ' + mi.via + ')';
  return shortModel(model);
}

export function shortModel(model) {
  const m = String(model || '').trim();
  if (!m) return '';
  if (m === SUNO_VERSION_NOT_RECORDED) return m;
  return m.replace(/\s*\(.*\)\s*$/, '');
}

/**
 * Where a song was made: 'sg' for SongGenerator songs (their model names the SG path, like
 * "Suno 4.5 (chirp-auk / SG Fusion)", or the song sits in the legacy SG archive), 'suno' for songs
 * made directly in Suno (a plain "Suno ..." model, or a "(Suno ...)" title from the Suno exporter),
 * and '' when neither can be told.
 */
export function trackSourceKind(track) {
  const t = track || {};
  const model = String(t.model || '');
  if (modelInfo(model).via || /\bSG\b/.test(model) || /song\s*generator/i.test(model)) return 'sg';
  if (String(t.archive || '').trim().toLowerCase() === 'sg') return 'sg';
  if (/^suno\b/i.test(model.trim())) return 'suno';
  if (/\(suno\b[^)]*\)\s*$/i.test(String(t.title || '')) || /\(suno\b[^)]*\)\.[a-z0-9]+$/i.test(String(t.filename || ''))) return 'suno';
  return '';
}

export const SOURCE_FILTERS = [
  { id: '', label: 'All' },
  { id: 'sg', label: 'SongGenerator' },
  { id: 'suno', label: 'Suno' },
];
