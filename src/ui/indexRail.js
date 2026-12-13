// A–Z index rail for the Library list (like the iOS Contacts side index).
// Drag or tap a letter to jump; a bubble shows the letter under your finger.
import { stripNikud } from '../utils/normalize.js';

export const RAIL_MIN_ITEMS = 20;
const HE = '\u05D0';
const ORDER = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', HE];

// Which rail group a title belongs to: A-Z (accents folded), the Hebrew alef for Hebrew, # for everything else.
export function groupOf(title) {
  const s = stripNikud(String(title || '')).trim();
  const ch = [...s][0] || '';
  const base = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/^[A-Z]/.test(base)) return base[0];
  if (/[\u0590-\u05FF]/.test(ch)) return HE;
  return '#'; // digits, punctuation and other scripts sort ahead of A in the list
}

// First list index of every group present, plus the ordered letter list for the rail.
export function buildIndex(items) {
  const first = new Map();
  items.forEach((t, i) => { const g = groupOf(t.title); if (!first.has(g)) first.set(g, i); });
  const present = ORDER.filter((g) => first.has(g));
  const letters = ORDER.filter((g) => g !== HE || first.has(g));
  // A letter with no songs jumps to the next letter that has some (or the last one).
  const target = (g) => {
    for (let k = ORDER.indexOf(g); k < ORDER.length; k++) if (first.has(ORDER[k])) return first.get(ORDER[k]);
    return present.length ? first.get(present[present.length - 1]) : 0;
  };
  return { first, present, letters, target };
}

// mode(): 'letters' (sorted by title) or 'scrub' (any other sort: a plain fast-scroll strip, bubble from labelFor).
export function createIndexRail({ root, scroller, host, rowHeight, getItems, isActive, mode = () => 'letters', labelFor = () => '' }) {
  const rail = document.createElement('div');
  rail.className = 'azrail'; rail.setAttribute('data-testid', 'az-rail'); rail.hidden = true;
  rail.setAttribute('role', 'group'); rail.setAttribute('aria-label', 'Jump to letter');
  const bubble = document.createElement('div');
  bubble.className = 'az-bubble'; bubble.setAttribute('data-testid', 'az-bubble'); bubble.hidden = true; bubble.setAttribute('aria-hidden', 'true');
  root.classList.add('has-rail'); root.appendChild(rail); root.appendChild(bubble);
  let index = null, shown = [], active = null, scrub = false;

  const jump = (g) => {
    const items = getItems();
    const i = scrub ? g : (index ? index.target(g) : 0);
    if (!items.length) return;
    const head = scroller.querySelector('.vhead');
    if (i === 0) { scroller.scrollTop = 0; return; }
    scroller.scrollTop = Math.max(0, host.offsetTop + i * rowHeight - (head ? head.offsetHeight : 0));
  };
  const letterAt = (clientY) => {
    const r = rail.getBoundingClientRect();
    if (r.height <= 0) return null;
    const f = Math.min(1, Math.max(0, (clientY - r.top) / r.height));
    if (scrub) { const n = getItems().length; return n ? Math.round(f * (n - 1)) : null; }
    if (!shown.length) return null;
    return shown[Math.min(shown.length - 1, Math.floor(f * shown.length))];
  };
  const mark = (g) => {
    if (g === active && g != null) return; active = g;
    rail.querySelectorAll('[data-l]').forEach((el) => el.classList.toggle('on', el.dataset.l === g));
    if (g == null) { bubble.textContent = ''; return; }
    bubble.textContent = scrub ? String(labelFor(getItems()[g]) || '') : g;
    bubble.classList.toggle('wide', bubble.textContent.length > 3);
  };
  const drag = (e) => {
    const g = letterAt(e.clientY); if (g == null) return;
    if (g !== active) { mark(g); jump(g); if (!scrub && navigator.vibrate) { try { navigator.vibrate(4); } catch (_) { /* ignore */ } } }
    const r = rail.getBoundingClientRect(); const rr = root.getBoundingClientRect();
    const y = scrub ? Math.min(r.height, Math.max(0, e.clientY - r.top)) : (shown.indexOf(g) + 0.5) * (r.height / shown.length);
    bubble.style.top = Math.round(r.top - rr.top + y) + 'px';
  };
  const start = (e) => {
    if (e.button != null && e.button > 0) return;
    e.preventDefault(); if (rail.setPointerCapture) { try { rail.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } }
    rail.classList.add('dragging'); bubble.hidden = false; active = null; drag(e);
  };
  const move = (e) => { if (rail.classList.contains('dragging')) { e.preventDefault(); drag(e); } };
  const end = (e) => {
    if (!rail.classList.contains('dragging')) return;
    rail.classList.remove('dragging'); bubble.hidden = true; mark(null);
    try { rail.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
  };
  rail.addEventListener('pointerdown', start);
  rail.addEventListener('pointermove', move);
  rail.addEventListener('pointerup', end);
  rail.addEventListener('pointercancel', end);

  const paint = () => {
    const items = getItems();
    if (!isActive() || items.length < RAIL_MIN_ITEMS) { rail.hidden = true; index = null; shown = []; return; }
    scrub = mode() === 'scrub';
    index = scrub ? null : buildIndex(items);
    rail.hidden = false; rail.classList.toggle('scrub', scrub);
    const head = scroller.querySelector('.vhead');
    rail.style.top = ((head ? head.offsetHeight : 120) + 8) + 'px';
    if (scrub) { shown = []; rail.innerHTML = '<span class="tick" aria-hidden="true"></span>'.repeat(12); return; }
    // Short screens can't fit every letter: show every other one (always keep #).
    const fit = Math.max(6, Math.floor(Math.max(120, rail.clientHeight || root.clientHeight - 170) / 17));
    const keep = Math.max(1, Math.ceil(index.letters.length / fit));
    shown = index.letters.filter((g, i) => keep === 1 || i % keep === 0 || g === '#');
    rail.innerHTML = shown.map((g) => '<span data-l="' + g + '" class="' + (index.first.has(g) ? '' : 'dim') + '" aria-hidden="true">' + g + '</span>').join('');
  };
  const ro = new ResizeObserver(() => { if (!rail.hidden) paint(); }); ro.observe(root);
  return { update: paint, destroy: () => { ro.disconnect(); rail.remove(); bubble.remove(); root.classList.remove('has-rail'); } };
}
