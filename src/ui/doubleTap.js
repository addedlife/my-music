// Double-tap detection from plain clicks (iOS Safari doesn't fire dblclick reliably on touch).
// Call on each tap with the thing tapped; returns true when it is the second tap on the same key within the window.
export const DOUBLE_TAP_MS = 380;
export function makeDoubleTap(ms = DOUBLE_TAP_MS) {
  let last = null;
  return (key, now = Date.now()) => {
    const hit = !!last && last.key === key && now - last.at <= ms;
    last = hit ? null : { key, at: now };
    return hit;
  };
}
