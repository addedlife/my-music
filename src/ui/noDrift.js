// Nothing in MusicMan scrolls sideways. If anything ever shifts the view (a focused field, a text drag, a wide child),
// put every non-scrolling box back at its left edge so the screen can always recover. Boxes that are meant to scroll
// sideways (the filter pills) have overflow-x auto or scroll and are left alone.
const SKIP = new Set(['auto', 'scroll']);

/** True when this element is a box that must never sit scrolled sideways. */
export function mustStayLeft(el, getStyle = (e) => globalThis.getComputedStyle(e)) {
  if (!el || !el.scrollLeft) return false;
  try { return !SKIP.has(getStyle(el).overflowX); } catch { return true; }
}

/** Sets every drifted box back to scrollLeft 0. Returns how many it moved. */
export function resetSideways(root = globalThis.document) {
  if (!root) return 0;
  let n = 0;
  const se = root.scrollingElement;
  if (se && se.scrollLeft) { se.scrollLeft = 0; n++; }
  for (const el of root.querySelectorAll('html, body, #app, .app, .main, .scroller, .view, .view-in, .sheet, .sheet-panel, .np-grid, .np-side, .panel-body, .modal-wrap, .bl-wrap, .bl-panel')) {
    if (mustStayLeft(el)) { el.scrollLeft = 0; n++; }
  }
  return n;
}

/** Catches the drift the moment it happens (scroll events do not bubble, so listen in the capture phase). */
export function installNoDrift(doc = globalThis.document, win = globalThis.window) {
  if (!doc || !win) return () => {};
  const onScroll = (e) => {
    const t = e.target === doc ? doc.scrollingElement : e.target;
    if (t && t.nodeType === 1 && mustStayLeft(t)) t.scrollLeft = 0;
    else if (t && t === doc.scrollingElement && t.scrollLeft) t.scrollLeft = 0;
  };
  const sweep = () => resetSideways(doc);
  doc.addEventListener('scroll', onScroll, true);
  for (const ev of ['resize', 'orientationchange', 'focusin', 'pageshow']) win.addEventListener(ev, sweep, true);
  doc.addEventListener('visibilitychange', sweep);
  return () => {
    doc.removeEventListener('scroll', onScroll, true);
    for (const ev of ['resize', 'orientationchange', 'focusin', 'pageshow']) win.removeEventListener(ev, sweep, true);
    doc.removeEventListener('visibilitychange', sweep);
  };
}
