import { modal, toast } from './components.js';
import { icon } from './icons.js';
import { escapeHtml } from '../utils/normalize.js';

const CFG_KEY = 'dmp:config';
export function getConfig() { try { return JSON.parse(localStorage.getItem(CFG_KEY) || '{}'); } catch { return {}; } }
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
    '<ol class="steps"><li><b>Create a Google Cloud project</b> at console.cloud.google.com → APIs & Services → enable the <i>Google Drive API</i>.</li>' +
    '<li><b>OAuth consent screen</b>: External, leave it in <i>Testing</i>, and add your own Google account as a Test User. Then Credentials → Create OAuth client ID → <i>Web application</i>, with this Authorized JavaScript origin: <code data-testid="origin">' + escapeHtml(location.origin) + '</code></li>' +
    '<li><b>Paste below</b> the Client ID, and the Folder ID of your Drive music folder (the part after <code>/folders/</code> in its URL — the folder holding <code>library-index.json</code> and <code>MP3s</code>).</li></ol>' +
    '<label class="lbl">OAuth Client ID<input class="field" name="clientId" data-testid="setup-client" placeholder="1234-abc.apps.googleusercontent.com" value="' + escapeHtml(cfg.clientId || '') + '"></label>' +
    '<label class="lbl">Drive Folder ID<input class="field" name="folderId" data-testid="setup-folder" placeholder="Folder ID" value="' + escapeHtml(cfg.folderId || '') + '"></label>' +
    '<div class="link-row"><button class="btn tonal sm" data-copy data-testid="copy-link">' + icon('link', 16) + 'Copy Setup Link</button><input class="field sm" readonly data-testid="setup-link" placeholder="Link for your other devices" aria-label="Setup link"></div>' +
    '<p class="muted small">Only these two IDs live in the link — no passwords or tokens. Open it once on each device to set it up.</p></div>';
  const r = await modal({ title: 'Google Drive Setup', body, wide: true, testid: 'setup-modal', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'save', label: 'Save & Reload', primary: true, testid: 'setup-save' }],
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
