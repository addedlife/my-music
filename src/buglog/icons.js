// Extra glyphs for the bug log, same style as ui/icons.js (24px grid, 2px round strokes).
const P = {
  bug: '<path d="M9 7.5V6.2a3 3 0 0 1 6 0v1.3M7 11h10M5 8.5l2.5 1.5M19 8.5L16.5 10M5 17l2.5-1.5M19 17l-2.5-1.5M12 11v9" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.5 10.5a4.5 5.5 0 0 1 9 0V15a4.5 4.5 0 0 1-9 0v-4.5Z" stroke="currentColor" stroke-width="2" fill="none" stroke-linejoin="round"/>',
  bulb: '<path d="M9 18h6M10 21h4M12 3.5a5.5 5.5 0 0 0-3.2 10c.8.6 1.2 1.3 1.2 2.2V16h4v-.3c0-.9.4-1.6 1.2-2.2a5.5 5.5 0 0 0-3.2-10Z" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  mic: '<rect x="9" y="3.5" width="6" height="11" rx="3" stroke="currentColor" stroke-width="2" fill="none"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>',
  clip: '<path d="M19 11.5l-7 7a4.5 4.5 0 0 1-6.4-6.4l7.4-7.4a3 3 0 0 1 4.3 4.3L9.8 16.4a1.5 1.5 0 0 1-2.1-2.1L14.5 7.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.5" stroke="currentColor" stroke-width="2" fill="none"/><path d="M15.5 8.5V6a2.5 2.5 0 0 0-2.5-2.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/>',
  send: '<path d="M20.5 3.5L10 14M20.5 3.5l-6.5 17-3-6.5L4.5 11l16-7.5Z" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
  reply: '<path d="M10 6L4.5 11.5 10 17M4.5 11.5H14a5.5 5.5 0 0 1 5.5 5.5v1.5" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
};
export function bicon(name, size = 20, cls = '') {
  return '<svg class="i ' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" aria-hidden="true">' + (P[name] || '') + '</svg>';
}
