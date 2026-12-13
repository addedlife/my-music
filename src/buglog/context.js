// Auto-captured context for a ticket: screen, track, version, device, time. No identity, no keys.
export function captureContext({ ctx, engine, version = '', now = new Date() } = {}) {
  const w = typeof window !== 'undefined' ? window : {};
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const tab = ctx && ctx.ui && ctx.ui.tab;
  const names = { library: 'Library', playlists: 'Playlists', metrics: 'Metrics', offline: 'Offline & Sync' };
  let screen = names[tab] || tab || 'unknown';
  if (tab === 'playlists' && ctx.ui.playlistDetail) screen += ' › playlist';
  const sheet = typeof document !== 'undefined' && document.querySelector('#sheet:not([hidden])');
  if (sheet) screen += ' › Now Playing';
  const out = {
    screen, appVersion: version, capturedAt: now.toISOString(),
    viewport: (w.innerWidth || 0) + 'x' + (w.innerHeight || 0), dpr: Math.round((w.devicePixelRatio || 1) * 100) / 100,
    platform: platformOf(nav.userAgent || ''), online: nav.onLine !== false,
    standalone: !!((w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) || nav.standalone),
    theme: typeof document !== 'undefined' ? document.documentElement.dataset.theme || '' : '',
  };
  try { out.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch {}
  const t = engine && engine.track;
  if (t) {
    out.track = { fileId: t.fileId, title: t.title, playing: !!engine.isPlaying, positionSec: Math.round((engine.currentTime || 0) * 10) / 10 };
    if (t.archive) out.track.archive = t.archive;
  }
  return out;
}
export function platformOf(ua) {
  const s = String(ua);
  const os = /iPad/.test(s) ? 'iPad' : /iPhone/.test(s) ? 'iPhone' : /Android/.test(s) ? 'Android' : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux|X11/.test(s) ? 'Linux' : 'unknown';
  const br = /Edg\//.test(s) ? 'Edge' : /CriOS|Chrome\//.test(s) ? 'Chrome' : /FxiOS|Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : 'browser';
  return os + ' · ' + br;
}
