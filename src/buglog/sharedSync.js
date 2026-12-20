// Origin-allowlisted 3-way Shared BugLog Sync client for MusicMan.
// Bridges MusicMan's local/Drive hook record (src/buglog/hook.js) with
// Shamash's unified owner shell and RabbiMetrics.
//
// Security:
//   - Exact event.origin allowlist — rejects all non-Shamash origins.
//   - Explicit targetOrigin on every postMessage — NEVER '*'.

import { getHookRecord, applyHookRecord, liveHookOf, newHookId, DEFAULT_HOOK_NAME } from './hook.js';

export const SHARED_BUGLOG_MSG = Object.freeze({
  PUSH: 'shamash:buglog-sync:push',
  PULL: 'shamash:buglog-sync:pull',
  STATE: 'shamash:buglog-sync:state',
  ACK: 'shamash:buglog-sync:ack',
});

export const ALLOWED_SHAMASH_ORIGINS = Object.freeze([
  'https://onetaskonly-app.firebaseapp.com',
  'https://onetaskonly-app.web.app',
]);

export function isLocalDevHostname(hostname = '') {
  const h = String(hostname || '').trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1';
}

export function isAllowedShamashOrigin(origin, { allowLocalhost = false } = {}) {
  const o = String(origin || '').trim();
  if (!o || o === '*' || o === 'null') return false;
  if (ALLOWED_SHAMASH_ORIGINS.includes(o)) return true;
  if (allowLocalhost) {
    try {
      const u = new URL(o);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && isLocalDevHostname(u.hostname)) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveParentShamashOrigin({ referrer = '', allowLocalhost = false } = {}) {
  if (referrer) {
    try {
      const o = new URL(referrer).origin;
      if (isAllowedShamashOrigin(o, { allowLocalhost })) return o;
    } catch {}
  }
  return ALLOWED_SHAMASH_ORIGINS[0];
}

export function toSharedBuglogConfig(rec) {
  const live = liveHookOf(rec);
  if (!live || !live.url || !live.key) return null;
  return {
    version: 1,
    updatedAtMs: Number(rec?.updatedAtMs) > 0 ? Number(rec.updatedAtMs) : Date.now(),
    updatedBy: 'musicman',
    live: {
      name: live.name || DEFAULT_HOOK_NAME,
      url: live.url,
      key: live.key,
    },
    hooks: Array.isArray(rec?.hooks) ? rec.hooks : [live],
    liveId: rec?.liveId || live.id,
  };
}

/**
 * Merge incoming shared config from Shamash / RabbiMetrics into MusicMan's
 * hook record WITHOUT deleting existing saved slots.
 */
export function applySharedConfigToMusicMan(config, storage = globalThis.localStorage) {
  if (!config || typeof config !== 'object') return null;
  const liveIn = config.live && typeof config.live === 'object' ? config.live : config;
  const url = String(liveIn.url || '').trim();
  const key = String(liveIn.key || '').trim();
  if (!url || !key) return null;
  try {
    if (new URL(url).protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const incomingMs = Number(config.updatedAtMs) > 0 ? Number(config.updatedAtMs) : Date.now();
  const cur = getHookRecord(storage) || { hooks: [], liveId: '', muse: { live: false, email: '' }, updatedAtMs: 0 };
  if (cur.updatedAtMs && cur.updatedAtMs > incomingMs) return cur;

  const hooks = Array.isArray(cur.hooks) ? cur.hooks.map((h) => ({ ...h })) : [];
  const name = String(liveIn.name || DEFAULT_HOOK_NAME).trim() || DEFAULT_HOOK_NAME;
  let target = hooks.find((h) => h.id === cur.liveId) || hooks.find((h) => h.url === url);
  if (target) {
    target.url = url;
    target.key = key;
    if (name) target.name = name;
  } else {
    target = { id: newHookId(hooks), name, url, key };
    hooks.push(target);
  }
  const nextRec = {
    hooks,
    liveId: target.id,
    muse: cur.muse || { live: false, email: '' },
    updatedAtMs: incomingMs,
  };
  applyHookRecord(nextRec, storage);
  return getHookRecord(storage);
}

export function createMusicManBuglogBridge({
  win = typeof window !== 'undefined' ? window : null,
  parentWin = typeof window !== 'undefined' && window.parent !== window ? window.parent : null,
  parentOrigin = null,
  storage = typeof localStorage !== 'undefined' ? localStorage : null,
  onApplied = null,
  allowLocalhost = typeof window !== 'undefined' ? isLocalDevHostname(window.location?.hostname) : false,
} = {}) {
  let activeParentOrigin = parentOrigin || resolveParentShamashOrigin({
    referrer: typeof document !== 'undefined' ? document.referrer : '',
    allowLocalhost,
  });

  const postToParent = (payload) => {
    if (!parentWin || typeof parentWin.postMessage !== 'function') return false;
    if (!isAllowedShamashOrigin(activeParentOrigin, { allowLocalhost }) || activeParentOrigin === '*') return false;
    try {
      parentWin.postMessage(payload, activeParentOrigin);
      return true;
    } catch {
      return false;
    }
  };

  const handleMessage = (event) => {
    if (!event || !event.data || typeof event.data !== 'object') return { handled: false, reason: 'no_data' };
    if (event.data.type !== SHARED_BUGLOG_MSG.STATE && event.data.type !== SHARED_BUGLOG_MSG.ACK) {
      return { handled: false, reason: 'unrelated' };
    }
    if (!isAllowedShamashOrigin(event.origin, { allowLocalhost })) return { handled: false, reason: 'disallowed_origin' };
    activeParentOrigin = event.origin;

    if (event.data.type === SHARED_BUGLOG_MSG.STATE) {
      const updated = applySharedConfigToMusicMan(event.data.config, storage);
      if (updated && typeof onApplied === 'function') onApplied(updated);
      return { handled: true, action: 'state', updated };
    }
    return { handled: true, action: 'ack', applied: !!event.data.applied };
  };

  const pushLocalRecord = () => {
    const rec = getHookRecord(storage);
    const cfg = toSharedBuglogConfig(rec);
    if (!cfg) return false;
    return postToParent({ type: SHARED_BUGLOG_MSG.PUSH, config: cfg });
  };

  const requestPull = () => postToParent({ type: SHARED_BUGLOG_MSG.PULL });

  let attached = false;
  const attach = () => {
    if (attached || !win) return;
    win.addEventListener('message', handleMessage);
    attached = true;
    requestPull();
  };
  const detach = () => {
    if (!attached || !win) return;
    win.removeEventListener('message', handleMessage);
    attached = false;
  };

  return { attach, detach, handleMessage, pushLocalRecord, requestPull };
}
