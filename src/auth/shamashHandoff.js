// Sign-in handoff from Shamash when MusicMan runs inside Shamash's app switcher.
// Browsers keep storage inside a cross-site frame apart from the standalone app, so the
// frame would otherwise start signed out. MusicMan asks its parent for a one-time
// Firebase custom token; Shamash gets it from POST /session/handoff, which only answers
// the verified owner.

export const HANDOFF_REQUEST = 'musicman:handoff:request';
export const HANDOFF_ACK = 'musicman:handoff:ack';
export const HANDOFF_RESPONSE = 'musicman:handoff:response';
export const HANDOFF_ORIGINS = Object.freeze(['https://onetaskonly-app.firebaseapp.com', 'https://onetaskonly-app.web.app']);
const OPTOUT_KEY = 'dmp:handoffOff';

export function isEmbedded(win = globalThis.window) {
  try { return !!win && !!win.parent && win.parent !== win; } catch { return false; }
}

// After an explicit sign-out, stay signed out until this Shamash session ends.
export function pauseHandoff(storage = globalThis.sessionStorage) { try { storage.setItem(OPTOUT_KEY, '1'); } catch {} }
export function handoffPaused(storage = globalThis.sessionStorage) { try { return storage.getItem(OPTOUT_KEY) === '1'; } catch { return false; } }

/** Resolves to a custom token, or '' when no Shamash parent answers. Never rejects. */
export function requestHandoffToken({ win = globalThis.window, origins = HANDOFF_ORIGINS, ackMs = 1500, timeoutMs = 15000 } = {}) {
  if (!isEmbedded(win)) return Promise.resolve('');
  const nonce = Math.random().toString(36).slice(2) + Date.now().toString(36);
  return new Promise((resolve) => {
    let timer = 0;
    const done = (token) => { clearTimeout(timer); win.removeEventListener('message', onMsg); resolve(token || ''); };
    function onMsg(e) {
      if (!e || e.source !== win.parent || !origins.includes(e.origin)) return;
      const d = e.data;
      if (!d || d.nonce !== nonce) return;
      if (d.type === HANDOFF_ACK) { clearTimeout(timer); timer = setTimeout(() => done(''), timeoutMs); }
      else if (d.type === HANDOFF_RESPONSE) done(typeof d.token === 'string' ? d.token : '');
    }
    win.addEventListener('message', onMsg);
    timer = setTimeout(() => done(''), ackMs);
    // The request carries nothing secret. The browser drops it unless the parent has that origin.
    for (const o of origins) { try { win.parent.postMessage({ type: HANDOFF_REQUEST, nonce }, o); } catch {} }
  });
}
