// Pure RBAC permission helpers & multi-user storage/cache isolation (no DOM side effects in pure checks).

export function isAdminSession(session) {
  if (!session) return false;
  return session.status === 'active' && session.role === 'admin';
}

export function isActiveSession(session) {
  return !!session && session.status === 'active';
}

export function canUseUpmaster(session) {
  return isAdminSession(session);
}

export function canUseSunoExporter(session) {
  return isAdminSession(session);
}

export function canEditLibrary(session) {
  return isAdminSession(session);
}

export function canViewAdmin(session) {
  return isAdminSession(session);
}

export function canShowDriveLinks(session) {
  return isAdminSession(session);
}

export function canShowSunoLinks(session) {
  return isAdminSession(session);
}

export function canDownloadMp3(session) {
  if (isAdminSession(session)) return true;
  return isActiveSession(session) && !!(session.permissions && session.permissions.allowMp3Download);
}

export function canShareSong(session) {
  if (isAdminSession(session)) return true;
  return isActiveSession(session) && !!(session.permissions && session.permissions.allowShare);
}

export function dbNameForSession({ demoMode = '', uid = '' } = {}) {
  if (demoMode === 'real') return uid ? 'dmp-real-' + uid : 'dmp-real';
  if (demoMode === '1') return uid ? 'dmp-demo-' + uid : 'dmp-demo';
  if (uid) return 'dmp-u-' + String(uid).replace(/[^a-zA-Z0-9_-]/g, '_');
  return 'dmp';
}

/**
 * RedTeam #6: On sign-out or UID switch, stop audio playback, revoke active ObjectURLs,
 * clear Service Worker Cache Storage, and clear per-session keys so no previous user's
 * audio or metadata survives in memory or shared browser caches.
 */
export async function purgeUserCaches({ engine = null, art = null, reload = true } = {}) {
  try {
    if (engine && typeof engine.pause === 'function') engine.pause();
    if (engine && engine.audio) {
      engine.audio.pause();
      if (engine.audio.src && engine.audio.src.startsWith('blob:')) {
        try { URL.revokeObjectURL(engine.audio.src); } catch {}
      }
      engine.audio.removeAttribute('src');
      engine.audio.load();
    }
  } catch {}
  try {
    if (art && typeof art.clearMemory === 'function') art.clearMemory();
  } catch {}
  try {
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k).catch(() => false)));
    }
  } catch {}
  try {
    sessionStorage.clear();
  } catch {}
  if (reload && typeof location !== 'undefined' && typeof location.reload === 'function') {
    location.reload();
  }
}
