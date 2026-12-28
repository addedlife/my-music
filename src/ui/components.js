import { icon } from './icons.js';
import { escapeHtml, stripNikud } from '../utils/normalize.js';
import { art } from '../art/artManager.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- artwork ----------
function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
const PALETTES = [[18, 38], [340, 20], [265, 320], [200, 245], [150, 190], [28, 350], [45, 15], [215, 280], [175, 210], [300, 350]];
export function artStyle(track) {
  const h = hash(track ? track.fileId + (track.archive || '') : 'x');
  const [a, b] = PALETTES[h % PALETTES.length];
  const ang = 120 + (h % 90);
  return '--a1:hsl(' + a + ' 78% 58%);--a2:hsl(' + b + ' 70% 40%);--ang:' + ang + 'deg';
}
export function artGlyph(track) {
  const t = stripNikud(track && track.title || '').trim();
  const ch = [...t.replace(/^[^\p{L}\p{N}]+/u, '')][0] || '♪';
  return escapeHtml(ch.toUpperCase());
}
// Real cover art when we already have it in memory (no flash on re-render); otherwise the generated tile.
// The art manager fills in the picture later for any .art[data-fid] it sees (see src/art/artManager.js).
export function artHtml(track, cls = '', playingBars = false) {
  const big = /(^|\s)xl(\s|$)/.test(cls);
  const url = track && track.fileId ? art.urlFor(track, big ? 'full' : 'thumb') : null;
  return '<div class="art ' + cls + (url ? ' has-img' : '') + '" style="' + artStyle(track) + '"' + (track && track.fileId ? ' data-fid="' + escapeHtml(track.fileId) + '"' : '') + '>' +
    (url ? '<img class="art-img" src="' + url + '" alt="" draggable="false">' : '') +
    '<span class="glyph" dir="auto">' + artGlyph(track) + '</span>' + (playingBars ? '<span class="eq"><i></i><i></i><i></i></span>' : '') + '</div>';
}

// ---------- stars ----------
export function starsHtml(rating, { size = 16, cls = '', testid = '', mmRating = 0 } = {}) {
  const mm = Number(mmRating) || 0;
  let s = '<div class="stars ' + cls + (mm > 0 ? ' has-mm' : '') + '" role="radiogroup" aria-label="Rating"' + (testid ? ' data-testid="' + testid + '"' : '') + (mm > 0 ? ' data-mm-rating="' + mm + '"' : '') + '>';
  for (let i = 1; i <= 5; i++) {
    const on = i <= rating;
    const isMm = mm > 0 && i <= mm;
    const inner = isMm
      ? '<span class="mm-star-bg" aria-hidden="true">' + icon('star', size + 8) + '</span><span class="star-fg">' + icon('star', on ? Math.max(10, size - 2) : size) + '</span>'
      : icon('star', size);
    s += '<button class="star' + (on ? ' on' : '') + (isMm ? ' mm' : '') + '" data-act="rate" data-v="' + i + '" role="radio" aria-checked="' + (i === rating) + '" aria-label="Rate ' + i + ' star' + (i > 1 ? 's' : '') + (isMm ? ' (MusicMan rated ' + mm + ')' : '') + '">' + inner + '</button>';
  }
  return s + '</div>';
}

// ---------- toast ----------
export function toast(msg, { action, onAction, timeout = 2600, kind = '' } = {}) {
  let host = $('#toasts');
  if (!host) { host = document.createElement('div'); host.id = 'toasts'; host.setAttribute('aria-live', 'polite'); document.body.appendChild(host); }
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.setAttribute('data-testid', 'toast');
  el.innerHTML = '<span>' + escapeHtml(msg) + '</span>' + (action ? '<button class="toast-act">' + escapeHtml(action) + '</button>' : '');
  host.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  const close = () => { el.classList.remove('in'); setTimeout(() => el.remove(), 250); };
  if (action) el.querySelector('button').onclick = () => { onAction && onAction(); close(); };
  setTimeout(close, timeout);
}

// ---------- popover menu ----------
let openPop = null;
export function closePopover() { if (openPop) { openPop.remove(); openPop = null; document.removeEventListener('pointerdown', outside, true); document.removeEventListener('keydown', onEsc, true); } }
function outside(e) { if (openPop && !openPop.contains(e.target) && !(openPop._anchor && openPop._anchor.contains(e.target))) closePopover(); }
function onEsc(e) { if (e.key === 'Escape') closePopover(); }

export function popover(anchor, contentHtml, { cls = '', onClick, testid = 'popover', align = 'end' } = {}) {
  const wasSame = openPop && openPop._anchor === anchor;
  closePopover();
  if (wasSame) return null;
  const el = document.createElement('div');
  el.className = 'popover ' + cls; el.setAttribute('role', 'menu'); el.setAttribute('data-testid', testid);
  el.innerHTML = contentHtml; el._anchor = anchor;
  document.body.appendChild(el);
  const r = anchor.getBoundingClientRect();
  const pw = el.offsetWidth, ph = el.offsetHeight;
  let left = align === 'start' ? r.left : r.right - pw;
  left = Math.max(8, Math.min(left, window.innerWidth - pw - 8));
  let top = r.bottom + 6;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 6);
  el.style.left = left + 'px'; el.style.top = top + 'px';
  requestAnimationFrame(() => el.classList.add('in'));
  openPop = el;
  setTimeout(() => { document.addEventListener('pointerdown', outside, true); document.addEventListener('keydown', onEsc, true); });
  if (onClick) el.addEventListener('click', (e) => { const b = e.target.closest('[data-v]'); if (b) { const keep = onClick(b.dataset.v, b, e); if (keep !== true) closePopover(); } });
  return el;
}

export function menu(anchor, items, onPick, opts = {}) {
  const html = items.map((it) => it.sep ? '<div class="menu-sep"></div>' : it.header ? '<div class="menu-h">' + escapeHtml(it.header) + '</div>' :
    '<button class="menu-item' + (it.danger ? ' danger' : '') + (it.checked ? ' checked' : '') + '" role="menuitem" data-v="' + escapeHtml(it.id) + '"' + (it.testid ? ' data-testid="' + it.testid + '"' : '') + '>' +
    (it.icon ? icon(it.icon, 18) : '') + '<span dir="auto">' + escapeHtml(it.label) + '</span>' + (it.checked ? icon('check', 16, 'mi-check') : '') + '</button>').join('');
  return popover(anchor, html, { ...opts, cls: 'menu ' + (opts.cls || ''), onClick: (v) => onPick(v) });
}

// ---------- modal ----------
export function modal({ title, body = '', actions = [], testid = 'modal', wide = false, onMount }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = '<div class="modal-back"></div><div class="modal' + (wide ? ' wide' : '') + '" role="dialog" aria-modal="true" data-testid="' + testid + '"><div class="modal-head"><h3>' + escapeHtml(title) + '</h3><button class="ic" data-close aria-label="Close">' + icon('x', 18) + '</button></div><div class="modal-body">' + body + '</div>' +
      (actions.length ? '<div class="modal-actions">' + actions.map((a) => '<button class="btn ' + (a.primary ? 'primary' : a.danger ? 'danger' : 'ghost') + '" data-res="' + a.id + '"' + (a.testid ? ' data-testid="' + a.testid + '"' : '') + '>' + escapeHtml(a.label) + '</button>').join('') + '</div>' : '') + '</div>';
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('in'));
    const close = (res) => { wrap.classList.remove('in'); setTimeout(() => wrap.remove(), 200); document.removeEventListener('keydown', key, true); resolve(res); };
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(null); } if (e.key === 'Enter' && e.target.tagName === 'INPUT') { const p = wrap.querySelector('[data-res].primary'); if (p) { e.preventDefault(); p.click(); } } };
    document.addEventListener('keydown', key, true);
    wrap.querySelector('.modal-back').onclick = () => close(null);
    wrap.querySelector('[data-close]').onclick = () => close(null);
    wrap.querySelectorAll('[data-res]').forEach((b) => b.onclick = () => close({ action: b.dataset.res, root: wrap, values: Object.fromEntries([...wrap.querySelectorAll('input[name],select[name],textarea[name]')].map((i) => [i.name, i.value])) }));
    onMount && onMount(wrap, close);
    const first = wrap.querySelector('input,textarea'); if (first) setTimeout(() => { if (!wrap.contains(document.activeElement)) first.focus(); }, 30); // never steal focus from a field the user already moved to
  });
}

export async function promptText(title, { value = '', placeholder = '', ok = 'Save', testid = 'prompt' } = {}) {
  const r = await modal({ title, testid, body: '<input class="field" name="v" dir="auto" data-testid="prompt-input" placeholder="' + escapeHtml(placeholder) + '" value="' + escapeHtml(value) + '">', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: ok, primary: true, testid: 'prompt-ok' }] });
  if (!r || r.action !== 'ok') return null;
  return r.values.v.trim() || null;
}

export async function confirmBox(title, text, { ok = 'OK', danger = false } = {}) {
  const r = await modal({ title, testid: 'confirm', body: '<p class="muted">' + escapeHtml(text) + '</p>', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: ok, primary: !danger, danger, testid: 'confirm-ok' }] });
  return !!r && r.action === 'ok';
}

export function downloadBlob(name, blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60000);
}

export function fmtBytes(n) {
  n = Number(n) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(2) + ' GB';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + ' MB';
  if (n >= 1e3) return Math.round(n / 1e3) + ' KB';
  return n + ' B';
}

export function timeAgo(ts) {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}
