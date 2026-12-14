// Bug-log button + sheet: a port of the Shamash bug log's features to this vanilla app.
// Floating icon on every screen -> quick entry sheet (type, text, voice, screenshots, send-now) with auto-captured
// context; filterable list with status menu, notes/replies, resolve-with-verification; copy-for-team and run brief;
// the sender that hands tickets to MusicMan; works offline (local queue, merged into Drive's bug-log.json later).
import './buglog.css';
import * as idb from '../storage/idb.js';
import { icon } from '../ui/icons.js';
import { bicon } from './icons.js';
import { modal, menu, toast, confirmBox, downloadBlob } from '../ui/components.js';
import { escapeHtml } from '../utils/normalize.js';
import { BugStore } from './store.js';
import { TYPES, STATUSES, VERIFICATIONS, FILTERS, typeOf, statusOf, statusId, matchesFilter, displayText, formatRel, sequenceNumbers, TRUNCATE_AT } from './model.js';
import { threadNotes, noteAuthor, noteKey, OWNER } from './notes.js';
import { copyForTeam, runBrief, ticketText, contextLine } from './handoff.js';
import { captureContext } from './context.js';
import { getHook, saveHook, maskKey, validHookUrl, buildPayload, pickOpen, sendToMusicMan, reasonWords } from './hook.js';
import { driveRemote, canSync, LOG_ID_KEY } from './driveRemote.js';

const CORNER_KEY = 'dmp:buglogCorner';
const QUEUE_KEY = 'dmp:buglogSendQueue';
const shots = {
  get: (name) => idb.metaGet('bugshot:' + name).catch(() => null),
  put: (name, blob) => idb.metaSet('bugshot:' + name, blob),
};

async function shrink(file, max = 1280) {
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.72));
    return blob || file;
  } catch { return file; }
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try { const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch { return false; }
}

export function mountBuglog({ ctx, adapter, version = '', demo = false }) {
  const store = new BugStore({ load: () => idb.metaGet('buglog'), save: (s) => idb.metaSet('buglog', s) });
  let remoteOverride = null;
  const S = { open: false, filter: 'all', expanded: new Set(), type: 'bug', text: '', sendNow: false, files: [], banner: null, mic: null, composing: false, tick: 0 };
  const getRemote = () => remoteOverride || (canSync(adapter) ? driveRemote(adapter) : null);
  const logFileId = () => { try { return localStorage.getItem(LOG_ID_KEY) || ''; } catch { return ''; } };

  // ---------- DOM skeleton ----------
  const root = document.createElement('div'); root.id = 'buglog-root';
  root.innerHTML =
    '<button class="bl-fab" data-testid="buglog-fab" aria-label="Report a bug or an idea" title="Bug log"><span class="bl-fab-ic">' + bicon('bug', 20) + '</span><span class="bl-badge" hidden data-testid="buglog-badge"></span></button>' +
    '<div class="bl-wrap" hidden><div class="bl-back"></div>' +
    '<section class="bl-panel" role="dialog" aria-label="Bug log" data-testid="buglog-panel">' +
      '<header class="bl-head"><span class="bl-mark">' + bicon('bug', 20) + '</span><h2>Bug log</h2><span class="bl-count" data-testid="buglog-count"></span><button class="ic" data-bl="close" aria-label="Close bug log" data-testid="buglog-close">' + icon('x', 18) + '</button></header>' +
      '<div class="bl-body"><div class="bl-banner" hidden role="status"></div>' +
        '<div class="bl-add">' +
          '<div class="bl-types" role="radiogroup" aria-label="Type">' + TYPES.map((t) => '<button class="bl-type" role="radio" data-type="' + t.id + '" data-testid="buglog-type-' + t.id + '">' + bicon(t.icon, 16) + t.label + '</button>').join('') + '</div>' +
          '<textarea class="field bl-text" rows="3" dir="auto" data-testid="buglog-text" placeholder="What’s wrong, or what should change?" aria-label="Describe the bug or improvement"></textarea>' +
          '<div class="bl-files"></div>' +
          '<details class="bl-ctx"><summary data-testid="buglog-ctx-sum">Auto-attached context</summary><div class="small muted" data-testid="buglog-ctx"></div></details>' +
          '<div class="bl-add-row"><button class="ic" data-bl="mic" aria-label="Dictate" title="Dictate" data-testid="buglog-mic" hidden>' + bicon('mic', 19) + '</button>' +
            '<button class="ic" data-bl="attach" aria-label="Add a screenshot" title="Add a screenshot" data-testid="buglog-attach">' + bicon('clip', 19) + '</button><input type="file" accept="image/*" multiple hidden data-testid="buglog-file">' +
            '<label class="bl-sendnow"><input type="checkbox" data-testid="buglog-sendnow"> Send to MusicMan now</label>' +
            '<button class="btn primary sm" data-bl="add" data-testid="buglog-add">Add</button></div>' +
        '</div>' +
        '<div class="bl-filters" role="toolbar" aria-label="Filter">' + FILTERS.map((f) => '<button class="chip" data-filter="' + f.id + '" data-testid="buglog-filter-' + f.id + '">' + f.label + '</button>').join('') + '</div>' +
        '<div class="bl-list" data-testid="buglog-list"></div></div>' +
      '<footer class="bl-foot"><span class="bl-sync small muted" data-testid="buglog-sync"></span>' +
        '<button class="btn tonal sm" data-bl="copylist" data-testid="buglog-copy">' + bicon('copy', 16) + 'Copy list</button>' +
        '<span class="bl-split"><button class="btn primary sm" data-bl="send" data-testid="buglog-send">' + bicon('send', 16) + 'Send to MusicMan</button><button class="btn primary sm bl-caret" data-bl="more" aria-label="More bug log actions" data-testid="buglog-more">' + icon('chevronDown', 16) + '</button></span></footer>' +
    '</section></div>';
  document.body.appendChild(root);
  const $q = (s) => root.querySelector(s);
  const fab = $q('.bl-fab'), wrap = $q('.bl-wrap'), ta = $q('.bl-text'), listEl = $q('.bl-list'), fileInput = $q('input[type=file]');
  const micBtn = $q('[data-bl=mic]'); const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Rec) micBtn.hidden = false;

  // ---------- FAB placement (corner, safe-area aware, clear of the player) ----------
  const corner = () => { try { return localStorage.getItem(CORNER_KEY) || 'tr'; } catch { return 'tr'; } };
  function layoutFab() {
    const c = corner(); fab.dataset.corner = c;
    const mini = document.getElementById('mini'); const nav = document.querySelector('.nav');
    const vh = window.innerHeight; let lowest = vh;
    for (const el of [mini, nav]) { if (!el || !el.offsetHeight) continue; const r = el.getBoundingClientRect(); if (r.width > window.innerWidth * 0.5 || r.left > 8) lowest = Math.min(lowest, r.top); }
    root.style.setProperty('--bl-bottom', Math.max(14, vh - lowest + 12) + 'px');
    const navEl = document.querySelector('.nav'); const side = navEl && window.innerWidth >= 900 ? navEl.getBoundingClientRect().right : 0;
    root.style.setProperty('--bl-left', side + 'px');
  }
  window.addEventListener('resize', layoutFab);
  const mo = document.getElementById('mini'); if (mo && window.ResizeObserver) new ResizeObserver(layoutFab).observe(mo);
  new MutationObserver(layoutFab).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  layoutFab();

  let drag = null;
  fab.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId }; });
  fab.addEventListener('pointermove', (e) => {
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) > 10) { drag.moved = true; try { fab.setPointerCapture(drag.id); } catch {} fab.classList.add('dragging'); }
    if (drag.moved) { fab.style.transform = 'translate(' + dx + 'px,' + dy + 'px)'; }
  });
  const endDrag = (e) => {
    if (!drag) return; const d = drag; drag = null; fab.classList.remove('dragging');
    if (!d.moved) return;
    fab.style.transform = '';
    const r = { x: e.clientX, y: e.clientY };
    const c = (r.y < window.innerHeight / 2 ? 't' : 'b') + (r.x < window.innerWidth / 2 ? 'l' : 'r');
    try { localStorage.setItem(CORNER_KEY, c); } catch {} layoutFab(); fab._justDragged = true; setTimeout(() => { fab._justDragged = false; }, 50);
  };
  fab.addEventListener('pointerup', endDrag); fab.addEventListener('pointercancel', endDrag);
  fab.addEventListener('click', () => { if (!fab._justDragged) setOpen(true); });

  // ---------- open / close ----------
  function setOpen(v) {
    S.open = v; wrap.hidden = !v; fab.classList.toggle('hidden', v);
    document.body.classList.toggle('bl-open', v);
    if (v) { refreshContext(); renderAll(); setTimeout(() => ta.focus(), 60); }
    else { stopMic(); }
  }
  document.addEventListener('keydown', (e) => { if (S.open && e.key === 'Escape' && !document.querySelector('.modal-wrap,.popover')) setOpen(false); });
  $q('.bl-back').addEventListener('click', () => setOpen(false));

  // ---------- composer ----------
  function refreshContext() {
    const c = captureContext({ ctx, engine: ctx.engine, version });
    S.context = c;
    $q('[data-testid=buglog-ctx]').textContent = contextLine(c, { isolate: true }) || 'none';
    $q('[data-testid=buglog-ctx-sum]').textContent = 'Auto-attached: ' + c.screen + (c.track ? ' · \u2068' + c.track.title + '\u2069' : '') + ' · v' + (version || '?');
  }
  function renderTypes() { root.querySelectorAll('.bl-type').forEach((b) => { const on = b.dataset.type === S.type; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }); }
  $q('.bl-types').addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) { S.type = b.dataset.type; renderTypes(); } });
  ta.addEventListener('input', () => { S.text = ta.value; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 220) + 'px'; });
  const sendNowEl = $q('[data-testid=buglog-sendnow]'); sendNowEl.checked = S.sendNow; sendNowEl.addEventListener('change', () => { S.sendNow = sendNowEl.checked; });

  async function addFiles(files) {
    for (const f of [...files].filter((f) => f && /^image\//.test(f.type))) {
      const blob = await shrink(f);
      S.files.push({ blob, url: URL.createObjectURL(blob) });
    }
    renderFiles();
  }
  function renderFiles() {
    $q('.bl-files').innerHTML = S.files.map((f, i) => '<span class="bl-thumb"><img src="' + f.url + '" alt="screenshot ' + (i + 1) + '"><button data-rmfile="' + i + '" aria-label="Remove screenshot">' + icon('x', 12) + '</button></span>').join('');
  }
  $q('.bl-files').addEventListener('click', (e) => { const b = e.target.closest('[data-rmfile]'); if (!b) return; const [f] = S.files.splice(+b.dataset.rmfile, 1); URL.revokeObjectURL(f.url); renderFiles(); });
  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  ta.addEventListener('paste', (e) => { const fs = [...(e.clipboardData ? e.clipboardData.files : [])].filter((f) => /^image\//.test(f.type)); if (fs.length) { e.preventDefault(); addFiles(fs); } });

  function stopMic() { if (S.mic) { try { S.mic.stop(); } catch {} S.mic = null; micBtn.classList.remove('live'); } }
  function toggleMic() {
    if (S.mic) { stopMic(); return; }
    const r = new Rec(); r.lang = navigator.language || 'en-US'; r.interimResults = true; r.continuous = true;
    const base = ta.value ? ta.value.replace(/\s*$/, ' ') : '';
    r.onresult = (ev) => { let t = ''; for (const res of ev.results) t += res[0].transcript; ta.value = base + t; S.text = ta.value; };
    r.onend = () => { S.mic = null; micBtn.classList.remove('live'); }; r.onerror = () => { S.mic = null; micBtn.classList.remove('live'); };
    try { r.start(); S.mic = r; micBtn.classList.add('live'); } catch { toast('Dictation is not available here'); }
  }

  async function addTicket() {
    const text = ta.value.trim(); if (!text) { ta.focus(); return null; }
    stopMic(); refreshContext();
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const atts = S.files.map((f, i) => ({ name: 'bug-shot-' + stamp + '-' + (i + 1) + '.jpg', type: f.blob.type || 'image/jpeg', size: f.blob.size }));
    for (let i = 0; i < atts.length; i++) await shots.put(atts[i].name, S.files[i].blob);
    const bug = store.add({ text, type: S.type, context: S.context, attachments: atts });
    S.files.forEach((f) => URL.revokeObjectURL(f.url)); S.files = []; renderFiles();
    ta.value = ''; S.text = ''; ta.style.height = '';
    toast('Added to the bug log');
    const wasSend = S.sendNow; S.sendNow = false; sendNowEl.checked = false; // like Shamash: clears after every send
    if (wasSend && bug) await sendTickets([bug.id], { quiet: false });
    return bug;
  }
  $q('[data-bl=add]').addEventListener('click', addTicket);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addTicket(); } });

  // ---------- sender: hand tickets to MusicMan ----------
  function banner(text, kind = 'ok') {
    S.banner = text ? { text, kind } : null; const el = $q('.bl-banner');
    el.hidden = !text; el.className = 'bl-banner ' + kind; el.textContent = text || ''; el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    if (text) el.scrollIntoView && el.scrollIntoView({ block: 'nearest' });
  }
  $q('.bl-banner').addEventListener('click', () => banner(null));
  const queued = () => { try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]'); } catch { return []; } };
  const setQueued = (a) => { try { localStorage.setItem(QUEUE_KEY, JSON.stringify([...new Set(a)])); } catch {} };

  async function sendTickets(ids = null, { quiet = false } = {}) {
    const picked = pickOpen(store.bugs, ids);
    if (!picked.length) { if (!quiet) toast('Nothing unresolved to send'); return { ok: false, reason: 'empty' }; }
    const payload = buildPayload(store.bugs, { ids: picked.map((b) => b.id), appVersion: version, logFileId: logFileId() });
    const res = await sendToMusicMan(payload);
    const n = picked.length;
    if (res.ok) {
      store.markSent(picked.map((b) => b.id)); setQueued(queued().filter((x) => !picked.some((b) => b.id === x)));
      banner((res.unconfirmed ? 'Sent to MusicMan' : 'MusicMan started') + ' on ' + n + ' ticket' + (n === 1 ? '' : 's') + '. Its progress shows in Grok Bot.', 'ok'); return res;
    }
    // Same fallback as Shamash: copy the brief so it can be pasted into the MusicMan chat.
    const copied = await copyText(runBrief(store.bugs, { appVersion: version }));
    if (res.reason === 'offline' || res.reason === 'unreachable') setQueued([...queued(), ...picked.map((b) => b.id)]);
    banner('MusicMan did not start on its own (' + reasonWords(res.reason, res.status) + ').' + (copied ? ' The brief is on your clipboard: paste it into the MusicMan chat to start.' : '') + (res.reason === 'offline' ? ' It will retry when you are back online.' : ''), 'error');
    return res;
  }
  window.addEventListener('online', async () => { const q = queued(); if (q.length && getHook()) { await sendTickets(q, { quiet: true }); } trySync(); });

  async function hookSettings() {
    const h = getHook();
    const r = await modal({ title: 'MusicMan hook', testid: 'hook-modal', wide: true,
      body: '<p class="muted small">The webhook address and key of the MusicMan routine that works this log. Save them once and they follow your Drive sign-in to every device. Never in the app’s code or in a setup link.</p>' +
        '<label class="lbl">Webhook URL<input class="field" name="url" data-testid="hook-url" placeholder="https://…" value="' + escapeHtml(h ? h.url : '') + '" autocomplete="off" autocapitalize="off" spellcheck="false"></label>' +
        '<label class="lbl">Key<input class="field" name="key" type="password" data-testid="hook-key" placeholder="' + (h ? maskKey(h.key) + ' (leave blank to keep)' : 'Paste the routine key') + '" autocomplete="off"></label>' +
        '<p class="small muted" data-testid="hook-status">' + (h ? 'A hook is saved. It follows your Drive sign-in, so you will not be asked again.' : 'No hook saved yet. Paste it once here and it follows your Drive sign-in.') + '</p>',
      actions: [{ id: 'remove', label: 'Remove', danger: false }, { id: 'test', label: 'Test' }, { id: 'save', label: 'Save', primary: true, testid: 'hook-save' }] });
    if (!r) return;
    const url = (r.values.url || '').trim(); const key = (r.values.key || '').trim() || (h ? h.key : '');
    if (r.action === 'remove') { saveHook({}); trySync(); toast('MusicMan hook removed'); return; }
    if (!validHookUrl(url)) { toast('Enter the https:// webhook address', { kind: 'err' }); return; }
    if (!key) { toast('Paste the routine key', { kind: 'err' }); return; }
    saveHook({ url, key }); trySync();
    if (r.action === 'test') {
      const res = await sendToMusicMan({ test: true, source: 'bot-hooks-form', event: 'webhook.test', app: 'MusicMan', repo: 'addedlife/my-music', count: 0, ids: [] });
      toast(res.ok ? (res.unconfirmed ? 'Sent to MusicMan' : 'MusicMan accepted the test') : 'Test failed: ' + reasonWords(res.reason, res.status), { kind: res.ok ? '' : 'err', timeout: 5000 });
    } else toast('MusicMan hook saved. It follows your Drive sign-in.');
  }

  // ---------- list ----------
  function rowHtml(b, seq) {
    const t = typeOf(b.type); const st = statusId(b); const open = S.expanded.has(b.id);
    const long = (b.text || '').trim().replace(/\s+/g, ' ').length > TRUNCATE_AT;
    let h = '<article class="bl-row' + (open ? ' open' : '') + ' st-' + st + '" data-id="' + b.id + '" data-testid="buglog-row">' +
      '<div class="bl-row-main" data-act="toggle" role="button" tabindex="0" aria-expanded="' + open + '">' +
      '<span class="bl-ty ty-' + t.id + '" title="' + t.label + '">' + bicon(t.icon, 17) + '</span>' +
      '<div class="bl-row-body"><div class="bl-row-text" dir="auto">' + escapeHtml(open ? b.text : displayText(b)) + '</div>' +
      '<div class="bl-row-meta small muted">' + (seq && seq.open ? '#' + seq.open + ' open · ' : '') + 'no. ' + (seq ? seq.all : '') + ' · ' + escapeHtml(formatRel(b.createdAtMs)) + (b.context && b.context.screen ? ' · ' + escapeHtml(b.context.screen) : '') + '</div></div>' +
      '<span class="bl-pills">' + (b.sentAtMs ? '<span class="bl-sent" title="Sent to MusicMan">' + bicon('send', 12) + '</span>' : '') + (b.attachments && b.attachments.length ? '<span class="bl-sent" title="Screenshots">' + bicon('clip', 12) + b.attachments.length + '</span>' : '') +
      '<button class="bl-status s-' + st + '" data-act="status" data-testid="buglog-status" aria-label="Status: ' + statusOf(st).label + '">' + statusOf(st).label + '</button></span></div>';
    if (open) {
      h += '<div class="bl-detail">';
      if (long && b.summary) h += '<div class="small muted">Summary: ' + escapeHtml(b.summary) + '</div>';
      const cl = contextLine(b.context, { isolate: true }); if (cl) h += '<div class="bl-ctxline small muted" data-testid="buglog-row-ctx">' + escapeHtml(cl) + '</div>';
      if (b.attachments && b.attachments.length) h += '<div class="bl-atts">' + b.attachments.map((a) => '<span class="bl-att" data-shot="' + escapeHtml(a.name) + '"><span class="small muted">' + bicon('clip', 12) + escapeHtml(a.name) + (a.fileId ? ' · in Drive' : ' · waiting to upload') + '</span></span>').join('') + '</div>';
      const th = threadNotes(b.notes);
      if (th.length) {
        h += '<div class="bl-notes" data-testid="buglog-notes">' + th.map(({ note, replies }) => noteHtml(note, false) + replies.map((r) => noteHtml(r, true)).join('')).join('') + '</div>';
      }
      h += '<div class="bl-reply"><textarea class="field sm" rows="1" dir="auto" data-testid="buglog-note-text" placeholder="' + (st === 'resolved' ? 'Reply — this reopens the ticket' : 'Add a note for MusicMan') + '"></textarea><button class="btn tonal sm" data-act="note" data-testid="buglog-note-add">' + (st === 'resolved' ? 'Reply & reopen' : 'Add note') + '</button></div>';
      h += '<div class="bl-acts"><button class="btn ghost sm" data-act="copy">' + bicon('copy', 15) + 'Copy</button><button class="btn ghost sm" data-act="edit">' + icon('edit', 15) + 'Edit</button><button class="btn ghost sm" data-act="swap">' + bicon(b.type === 'bug' ? 'bulb' : 'bug', 15) + 'Make ' + (b.type === 'bug' ? 'improvement' : 'bug') + '</button>' +
        (st === 'unresolved' ? '<button class="btn ghost sm" data-act="sendone" data-testid="buglog-send-one">' + bicon('send', 15) + 'Send</button>' : '') + '<button class="btn danger-ghost sm" data-act="delete" data-testid="buglog-delete">' + icon('trash', 15) + 'Delete</button></div>';
      h += '</div>';
    }
    return h + '</article>';
  }
  function noteHtml(n, reply) {
    const who = noteAuthor(n) === OWNER ? 'You' : 'MusicMan';
    return '<div class="bl-note' + (reply ? ' reply' : '') + ' by-' + noteAuthor(n) + '"><div class="small muted">' + who + (n.verifiedBy ? ' · verified: ' + escapeHtml(n.verifiedBy) : '') + ' · ' + escapeHtml(formatRel(noteKey(n))) + (noteKey(n) != null && !reply ? '' : '') + '</div><div dir="auto">' + escapeHtml(n.text) + '</div>' +
      (!reply && noteKey(n) != null ? '<button class="bl-rp small" data-act="replyto" data-at="' + noteKey(n) + '">' + bicon('reply', 12) + 'Reply</button>' : '') + '</div>';
  }
  function renderList() {
    const seqs = sequenceNumbers(store.bugs);
    const rows = store.bugs.filter((b) => matchesFilter(b, S.filter));
    listEl.innerHTML = rows.length ? rows.map((b) => rowHtml(b, seqs.get(b.id))).join('') :
      '<div class="bl-empty muted" data-testid="buglog-empty">' + (store.bugs.length ? 'Nothing under this filter.' : 'No entries yet. Tap the bug icon any time something is off or could be better.') + '</div>';
    for (const el of listEl.querySelectorAll('[data-shot]')) {
      const name = el.dataset.shot; shots.get(name).then((blob) => { if (!blob || !el.isConnected) return; const img = document.createElement('img'); img.src = URL.createObjectURL(blob); img.alt = name; img.className = 'bl-shot'; el.prepend(img); }).catch(() => {});
    }
  }
  function renderChips() { root.querySelectorAll('.bl-filters .chip').forEach((c) => c.classList.toggle('on', c.dataset.filter === S.filter)); }
  function syncText() {
    if (demo && !remoteOverride) return 'Demo · saved on this device';
    const p = store.pending ? ' · waiting to sync' : '';
    if (store.syncState === 'syncing') return 'Syncing…';
    if (store.syncState === 'needs-signin') return 'Saved on this device · sign in to sync' ;
    if (store.syncState === 'error') return 'Saved on this device · sync failed, will retry';
    if (!getRemote()) return 'Saved on this device' + p + (adapter && adapter.kind === 'google' ? ' · sign in to sync' : '');
    return store.lastSyncMs && !store.pending ? 'Synced to Drive ' + formatRel(store.lastSyncMs) : 'Saved on this device' + p;
  }
  function renderChrome() {
    const open = store.unresolved;
    $q('[data-testid=buglog-count]').textContent = open + ' open · ' + store.bugs.length + ' total';
    const badge = $q('.bl-badge'); badge.hidden = open === 0; badge.textContent = open > 99 ? '99+' : String(open);
    $q('[data-testid=buglog-sync]').textContent = syncText(); $q('[data-testid=buglog-sync]').dataset.pending = store.pending ? '1' : '0';
    $q('[data-bl=send]').toggleAttribute('data-nohook', !getHook());
  }
  function renderAll() { renderTypes(); renderChips(); renderList(); renderChrome(); }
  store.addEventListener('change', () => { renderChrome(); if (S.open) renderList(); });

  // ---------- list actions ----------
  const idOf = (el) => el.closest('[data-id]').dataset.id;
  async function resolveFlow(id) {
    const r = await modal({ title: 'Resolve', testid: 'resolve-modal', wide: true,
      body: '<p class="muted small">Say what was wrong and what changes, in plain words. A ticket closed with nothing written tells you nothing a month later.</p><label class="lbl">Work note<textarea class="field" name="note" rows="4" data-testid="resolve-note" dir="auto" placeholder="One or two plain sentences: what was wrong, what you will see now."></textarea></label>' +
        '<label class="lbl">How do you know it is fixed?<select class="field" name="v" data-testid="resolve-verify">' + VERIFICATIONS.map((v) => '<option value="' + v.id + '"' + (v.id === 'unverified' ? ' selected' : '') + '>' + v.label + ' — ' + v.blurb + '</option>').join('') + '</select></label>',
      actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Resolve', primary: true, testid: 'resolve-ok' }] });
    if (!r || r.action !== 'ok') return;
    if (!r.values.note.trim()) { toast('A resolve needs a work note', { kind: 'err' }); return resolveFlow(id); }
    store.resolve(id, r.values.note, r.values.v); toast('Resolved');
  }
  async function editFlow(id) {
    const b = store.get(id); if (!b) return;
    const r = await modal({ title: 'Edit entry', testid: 'edit-modal', wide: true, body: '<textarea class="field" name="t" rows="6" dir="auto" data-testid="edit-text">' + escapeHtml(b.text) + '</textarea>', actions: [{ id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Save', primary: true, testid: 'edit-ok' }] });
    if (r && r.action === 'ok' && r.values.t.trim()) store.update(id, { text: r.values.t.trim(), summary: undefined });
  }
  listEl.addEventListener('click', async (e) => {
    const a = e.target.closest('[data-act]'); const row = e.target.closest('.bl-row'); if (!a || !row) return;
    const id = row.dataset.id; const b = store.get(id); if (!b) return; const act = a.dataset.act;
    if (act === 'status') {
      e.stopPropagation();
      menu(a, STATUSES.map((s) => ({ id: s.id, label: s.label, checked: s.id === statusId(b) })), (v) => { if (v === 'resolved') resolveFlow(id); else if (v !== statusId(b)) store.setStatus(id, v); }, { testid: 'status-menu' });
    } else if (act === 'toggle') { if (S.expanded.has(id)) S.expanded.delete(id); else S.expanded.add(id); renderList(); }
    else if (act === 'copy') { toast((await copyText(ticketText(b))) ? 'Entry copied' : 'Could not copy', { kind: '' }); }
    else if (act === 'edit') editFlow(id);
    else if (act === 'swap') store.update(id, { type: b.type === 'bug' ? 'idea' : 'bug' });
    else if (act === 'sendone') sendTickets([id]);
    else if (act === 'delete') { if (await confirmBox('Delete this entry?', 'It is removed from the log on every device.', { ok: 'Delete', danger: true })) { store.remove(id); S.expanded.delete(id); toast('Deleted'); } }
    else if (act === 'note') { const t = row.querySelector('[data-testid=buglog-note-text]'); const reopen = statusId(b) === 'resolved'; if (t.value.trim()) { store.addNote(id, t.value.trim(), { replyTo: row._replyTo }); toast(reopen ? 'Reply sent — ticket reopened' : 'Note added'); } }
    else if (act === 'replyto') { row._replyTo = +a.dataset.at; const t = row.querySelector('[data-testid=buglog-note-text]'); t.focus(); t.placeholder = 'Replying to a note…'; }
  });
  listEl.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.bl-row-main')) { e.preventDefault(); e.target.click(); } });
  root.querySelector('.bl-filters').addEventListener('click', (e) => { const c = e.target.closest('[data-filter]'); if (!c) return; S.filter = S.filter === c.dataset.filter ? 'all' : c.dataset.filter; renderChips(); renderList(); });

  // ---------- header / footer actions ----------
  root.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-bl]'); if (!b) return; const act = b.dataset.bl;
    if (act === 'close') setOpen(false);
    else if (act === 'attach') fileInput.click();
    else if (act === 'mic') toggleMic();
    else if (act === 'copylist') { const ok = await copyText(copyForTeam(store.bugs, { appVersion: version })); toast(ok ? 'List for the coding team copied (with ticket ids)' : 'Could not copy'); }
    else if (act === 'send') { if (!getHook()) { const ok = await copyText(runBrief(store.bugs, { appVersion: version })); banner('The MusicMan hook is not saved yet. Paste it once here, log ⋯ menu, MusicMan hook, and it follows your Drive sign-in to every device. Meanwhile the brief is on your clipboard: paste it into the MusicMan chat.', 'error'); if (!ok) toast('Could not copy'); return; } b.disabled = true; try { await sendTickets(null); } finally { b.disabled = false; } }
    else if (act === 'more') {
      menu(b, [
        { id: 'brief', label: 'Copy full run brief', icon: 'link' }, { id: 'list', label: 'Copy open list', icon: 'queue' }, { id: 'json', label: 'Download log (JSON)', icon: 'download' },
        { id: 'sync', label: 'Sync now', icon: 'sync', testid: 'buglog-sync-now' }, { sep: true }, { id: 'hook', label: 'MusicMan hook…', icon: 'settings', testid: 'buglog-hook' },
      ], async (v) => {
        if (v === 'brief') toast((await copyText(runBrief(store.bugs, { appVersion: version }))) ? 'Run brief copied' : 'Could not copy');
        else if (v === 'list') toast((await copyText(copyForTeam(store.bugs, { appVersion: version }))) ? 'Open list copied' : 'Could not copy');
        else if (v === 'json') downloadBlob('my-music-bug-log-' + new Date().toISOString().slice(0, 10) + '.json', new Blob([JSON.stringify({ bugs: store.bugs }, null, 1)], { type: 'application/json' }));
        else if (v === 'sync') { const ok = await trySync(true); if (ok === false) toast('Could not sync yet — saved on this device'); }
        else if (v === 'hook') hookSettings();
      }, { testid: 'buglog-more-menu' });
    }
  });

  // ---------- sync ----------
  let syncT = null;
  async function trySync(force = false) {
    const remote = getRemote(); if (!remote) { renderChrome(); return null; }
    const ok = await store.sync(remote, { appVersion: version, shots }); renderChrome(); return ok;
  }
  store.addEventListener('dirty', () => { clearTimeout(syncT); syncT = setTimeout(trySync, 2500); });
  if (adapter && adapter.addEventListener) adapter.addEventListener('authchange', () => setTimeout(trySync, 800));
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && store.pending) trySync(); });
  setInterval(() => { if (S.open) renderChrome(); }, 30000);

  const api = { store, open: () => setOpen(true), close: () => setOpen(false), sync: trySync, setRemote: (r) => { remoteOverride = r; }, send: sendTickets };
  store.init().then(() => { renderChrome(); if (S.open) renderList(); if (store.pending) setTimeout(trySync, 1500); else setTimeout(trySync, 3000); });
  return api;
}
