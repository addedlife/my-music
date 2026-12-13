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

export function shortModel(model) {
  const m = String(model || '').trim();
  if (!m) return '';
  return m.replace(/\s*\(.*\)\s*$/, '');
}
