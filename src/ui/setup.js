import { modal, toast } from './components.js';
import { icon } from './icons.js';
import { escapeHtml } from '../utils/normalize.js';

const CFG_KEY = 'dmp:config';
// The owner's Drive sign-in is built in, so no device ever asks for IDs: one Google sign-in is the whole setup.
// These are public OAuth client and folder IDs, not secrets. Saved values (setup link or Settings) win over them.
export const DEFAULT_CONFIG = {
  clientId: '57381884668-qusuecn2me8e6t6pbcp09dhpfo7aolar.apps.googleusercontent.com',
  folderId: '1WJoo7ZFNvcUm5d3bd0EPOVjU6u0zPbGn',
};
const BROKEN_CLIENT_ID = '57381884668-qusuecn2me8e6t6pbcp09dhpf07aolar.apps.googleusercontent.com';
export function mergeConfig(saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  if (String(s.clientId || '').trim() === BROKEN_CLIENT_ID) s.clientId = '';
  return {
    clientId: String(s.clientId || '').trim() || DEFAULT_CONFIG.clientId,
    folderId: String(s.folderId || '').trim() || DEFAULT_CONFIG.folderId,
  };
}
export function getConfig(storage = globalThis.localStorage) {
  try { return mergeConfig(JSON.parse(storage.getItem(CFG_KEY) || '{}')); } catch { return mergeConfig(null); }
}
export function saveConfig(c) { localStorage.setItem(CFG_KEY, JSON.stringify({ clientId: String(c.clientId || '').trim(), folderId: String(c.folderId || '').trim() })); }

function b64urlEncode(s) { return btoa(unescape(encodeURIComponent(s))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function b64urlDecode(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return decodeURIComponent(escape(atob(s))); }

export function setupLink(cfg) { return location.origin + location.pathname + '#setup=' + b64urlEncode(JSON.stringify({ c: cfg.clientId, f: cfg.folderId })); }

// Reads #setup=..., saves it, and immediately removes the hash from the address bar/history.
export function consumeSetupHash() {
  const m = /^#setup=([A-Za-z0-9_-]+)/.exec(location.hash || '');
  if (!m) return false;
  let ok = false;
  try { const o = JSON.parse(b64urlDecode(m[1])); if (o && (o.c || o.f)) { saveConfig({ clientId: o.c, folderId: o.f }); ok = true; } } catch {}
  history.replaceState(null, '', location.pathname + location.search);
  return ok;
}

export async function openSetupModal() {
  const cfg = getConfig();
  const body = '<div class="setup">' +
    '<p class="muted small">Your Google Drive sign-in is already built in. These IDs are only here if you ever need to change them.</p>' +
    '<label class="lbl">OAuth Client ID<input class="field" name="clientId" data-testid="setup-client" placeholder="1234-abc.apps.googleusercontent.com" value="' + escapeHtml(cfg.clientId || '') + '"></label>' +
    '<label class="lbl">Drive Folder ID<input class="field" name="folderId" data-testid="setup-folder" placeholder="Folder ID" value="' + escapeHtml(cfg.folderId || '') + '"></label>' +
    '<div class="link-row"><button class="btn tonal sm" data-copy data-testid="copy-link">' + icon('link', 16) + 'Copy Setup Link</button><input class="field sm" readonly data-testid="setup-link" placeholder="Link for your other devices" aria-label="Setup link"></div>' +
    '<p class="muted small">Only these two IDs live in the link, no passwords or tokens. You do not need the link on a new device. Sign in with Google and you are done.</p></div>';
  const r = await modal({ title: 'Google Drive', body, wide: true, testid: 'setup-modal', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save & Reload', primary: true, testid: 'setup-save' }],
    onMount: (root) => {
      const live = () => {
        const v = Object.fromEntries([...root.querySelectorAll('input[name]')].map((i) => [i.name, i.value.trim()]));
        root.querySelector('[data-testid="setup-link"]').value = v.clientId && v.folderId ? setupLink(v) : '';
      };
      root.addEventListener('input', live); live();
      root.querySelector('[data-copy]').onclick = async () => {
        const v = Object.fromEntries([...root.querySelectorAll('input[name]')].map((i) => [i.name, i.value.trim()]));
        if (!v.clientId || !v.folderId) { toast('Enter both IDs first'); return; }
        const link = setupLink(v);
        root.querySelector('[data-testid="setup-link"]').value = link;
        try { await navigator.clipboard.writeText(link); toast('Setup link copied'); } catch { toast('Link ready — copy it from the box'); }
      };
    } });
  if (r && r.action === 'save') {
    saveConfig(r.values);
    location.reload();
  }
}
