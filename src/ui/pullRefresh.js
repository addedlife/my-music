// Pull-to-refresh for the Library scroller. Activates only when the list is already
// at the top and the pointer moves down, so normal scrolling and iOS rubber-banding
// at the bottom stay untouched. Works with touch, pen and mouse.

export const PULL_THRESHOLD = 68;
export const PULL_MAX = 118;
export const PULL_RESISTANCE = 0.48;

export function resistedPull(dy) {
  const y = Math.max(0, Number(dy) || 0);
  return Math.min(PULL_MAX, y * PULL_RESISTANCE);
}

export function pullReady(distance, threshold = PULL_THRESHOLD) {
  return (Number(distance) || 0) >= threshold;
}

export function shouldTrackPull({ scrollTop = 0, dy = 0, dx = 0, busy = false, fromField = false } = {}) {
  if (busy || fromField) return false;
  if (scrollTop > 1) return false;
  if (dy <= 6) return false;
  if (Math.abs(dx) > dy) return false;
  return true;
}

function isField(el) {
  return !!(el && el.closest && el.closest('input,textarea,select,[contenteditable=true]'));
}

export function attachPullToRefresh(scroller, { onRefresh, host } = {}) {
  if (!scroller || typeof onRefresh !== 'function') return { destroy() {} };
  const root = host || scroller.parentElement || scroller;
  const indicator = document.createElement('div');
  indicator.className = 'ptr';
  indicator.dataset.testid = 'ptr-indicator';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.innerHTML = '<span class="ptr-spin" data-testid="ptr-spin"></span><span class="ptr-lbl" data-testid="ptr-label">Pull to refresh</span>';
  root.appendChild(indicator);

  let startX = 0, startY = 0, pulling = false, tracking = false, dist = 0, busy = false, pointerId = null, suppressClick = false;

  const setDist = (d, { animate = false } = {}) => {
    dist = d;
    indicator.classList.toggle('on', d > 8 || busy);
    indicator.classList.toggle('ready', pullReady(d) && !busy);
    indicator.classList.toggle('busy', busy);
    indicator.classList.toggle('animate', animate);
    indicator.style.setProperty('--ptr', Math.max(d, busy ? 52 : 0) + 'px');
    const lbl = indicator.querySelector('.ptr-lbl');
    if (lbl) lbl.textContent = busy ? 'Refreshing…' : pullReady(d) ? 'Release to refresh' : 'Pull to refresh';
    scroller.style.setProperty('--ptr-shift', (busy ? 52 : d) + 'px');
    scroller.classList.toggle('ptr-shift', d > 0 || busy);
  };

  const finish = async () => {
    if (busy) return;
    busy = true;
    setDist(52);
    try { await onRefresh(); }
    catch {}
    busy = false;
    setDist(0, { animate: true });
  };

  const onDown = (e) => {
    if (busy || e.button > 0) return;
    if (scroller.scrollTop > 1) return;
    if (isField(e.target)) return;
    startX = e.clientX; startY = e.clientY;
    tracking = true; pulling = false; pointerId = e.pointerId;
    suppressClick = false;
  };

  const onMove = (e) => {
    if (!tracking || busy) return;
    if (pointerId != null && e.pointerId !== pointerId) return;
    const dy = e.clientY - startY;
    const dx = e.clientX - startX;
    if (!pulling) {
      if (!shouldTrackPull({ scrollTop: scroller.scrollTop, dy, dx, busy, fromField: isField(e.target) })) {
        if (dy < -4 || Math.abs(dx) > 10 || scroller.scrollTop > 1) tracking = false;
        return;
      }
      pulling = true;
      try { scroller.setPointerCapture(e.pointerId); } catch {}
    }
    if (e.cancelable) e.preventDefault();
    setDist(resistedPull(dy));
  };

  const onUp = (e) => {
    if (!tracking) return;
    if (pointerId != null && e.pointerId !== pointerId) return;
    const go = pulling && pullReady(dist);
    const wasPulling = pulling;
    pulling = false; tracking = false; pointerId = null;
    try { scroller.releasePointerCapture(e.pointerId); } catch {}
    if (wasPulling) suppressClick = true;
    if (go) finish();
    else if (wasPulling) setDist(0, { animate: true });
  };

  const onClick = (e) => {
    if (!suppressClick) return;
    suppressClick = false;
    e.preventDefault();
    e.stopPropagation();
  };

  const onTouchMove = (e) => { if (pulling && e.cancelable) e.preventDefault(); };
  scroller.addEventListener('pointerdown', onDown);
  scroller.addEventListener('pointermove', onMove, { passive: false });
  scroller.addEventListener('pointerup', onUp);
  scroller.addEventListener('pointercancel', onUp);
  scroller.addEventListener('touchmove', onTouchMove, { passive: false });
  scroller.addEventListener('click', onClick, true);

  return {
    indicator,
    destroy() {
      scroller.removeEventListener('pointerdown', onDown);
      scroller.removeEventListener('pointermove', onMove);
      scroller.removeEventListener('pointerup', onUp);
      scroller.removeEventListener('pointercancel', onUp);
      scroller.removeEventListener('touchmove', onTouchMove);
      scroller.removeEventListener('click', onClick, true);
      indicator.remove();
      scroller.classList.remove('ptr-shift');
      scroller.style.removeProperty('--ptr-shift');
    },
    // Test hooks
    _state: () => ({ pulling, tracking, dist, busy }),
  };
}
