import { canUseUpmaster, canEditLibrary } from '../auth/roles.js';
import { icon } from './icons.js';
import { upmasterVisualState } from '../upmaster/status.js';
import { makeDoubleTap } from './doubleTap.js';
import { $, artHtml, starsHtml, menu } from './components.js';
import { escapeHtml, formatDuration, isSectionHeader, shortModel, sourceInfo } from '../utils/normalize.js';
import { SPEEDS, SLEEP_OPTIONS } from '../audio/playerEngine.js';

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0'; document.body.appendChild(ta); ta.select(); const ok = document.execCommand('copy'); ta.remove(); return ok; } catch { return false; }
}

export function mountPlayer(ctx) {
  const mini = $('#mini'); const sheet = $('#sheet');
  const E = ctx.engine;
  let panel = 'lyrics'; let sheetOpen = false; let lastControls = ''; let panelTrack = null; let dragging = false;

  const renderMini = () => {
    const t = E.track;
    document.body.classList.toggle('has-player', !!t);
    if (!t) { mini.innerHTML = ''; return; }
    const st = ctx.store.stats(t.fileId);
    mini.innerHTML = '<div class="mini-prog"><i></i></div><div class="mini-in" data-testid="mini-player">' +
      '<button class="mini-open" data-p="open" aria-label="Open Now Playing" data-testid="mini-open">' + artHtml(t, 'sm', E.isPlaying) + '<span class="mini-meta"><span class="mini-t" dir="auto" data-testid="mini-title">' + escapeHtml(t.title) + '</span><span class="mini-s">' + (E.loading ? 'Loading…' : E.lastError ? escapeHtml(E.lastError) : escapeHtml([shortModel(t.model), t.archive].filter(Boolean).join(' · '))) + '</span></span></button>' +
      starsHtml(st.rating, { size: 15, cls: 'mini-stars' }) +
      '<button class="ic heart' + (st.liked ? ' on' : '') + '" data-p="like" aria-label="Like" data-testid="mini-heart">' + icon(st.liked ? 'heartFill' : 'heart', 20) + '</button>' +
      '<button class="ic hide-sm" data-p="prev" aria-label="Previous">' + icon('prev', 22) + '</button>' +
      '<button class="play-btn sm" data-p="toggle" aria-label="' + (E.isPlaying ? 'Pause' : 'Play') + '" data-testid="mini-toggle">' + icon(E.isPlaying ? 'pause' : 'play', 22) + '</button>' +
      '<button class="ic" data-p="next" aria-label="Next" data-testid="mini-next">' + icon('next', 22) + '</button>' +
      '<button class="ic hide-sm" data-p="queue" aria-label="Queue" data-testid="mini-queue">' + icon('queue', 20) + '</button></div>';
    updateTime();
  };

  // Where the song came from, on one line: the model, then the engine and the SG path, like "Suno 4.5 (chirp-auk, via SG Fusion)".
  const sourceHtml = (t) => {
    const s = sourceInfo(t);
    return '<p class="np-src' + (s.known ? '' : ' unknown') + '" dir="auto" data-testid="np-source"><span class="np-src-l">' + escapeHtml(s.label) + '</span>' + '</p>';
  };

  const controlsHtml = () => {
    const t = E.track; const st = ctx.store.stats(t.fileId);
    const off = ctx.store.offline.has(t.fileId), dl = ctx.store.downloading.has(t.fileId);
    const sleepLbl = E.sleep === 'off' ? 'Sleep' : E.sleep === 'track' ? 'End of track' : Math.max(1, Math.ceil((E.sleepEndsAt - Date.now()) / 60000)) + 'm';
    return '<div class="np-art-wrap">' + artHtml(t, 'xl' + (E.isPlaying ? ' playing' : '')) + '</div>' +
      '<div class="np-head"><div class="np-titles"><h2 dir="auto" data-testid="np-title"' + (!ctx.session || canEditLibrary(ctx.session) ? ' title="Double-tap to edit"' : '') + '>' + escapeHtml(t.title) + '</h2><p class="np-sub">' + escapeHtml([t.archive, st.plays ? st.plays + ' plays' : ''].filter(Boolean).join(' · ')) + '</p>' + sourceHtml(t) + '</div>' +
      '<button class="ic lg heart' + (st.liked ? ' on' : '') + '" data-p="like" aria-label="Like" data-testid="np-heart">' + icon(st.liked ? 'heartFill' : 'heart', 26) + '</button>' +
      (!ctx.session || canUseUpmaster(ctx.session) ? '<button class="ic lg upmaster" data-p="upmaster" aria-label="Upmaster this song AI" title="Upmaster this song AI" data-testid="np-upmaster">' + icon('upmaster', 23) + '</button>' : '') + '</div>' +
      starsHtml(st.rating, { size: 26, cls: 'np-stars', testid: 'np-stars' }) +
      '<div class="seek"><input type="range" min="0" max="1" step="0.01" value="0" aria-label="Seek" data-testid="seek"><div class="times"><span data-testid="time-cur">0:00</span><span data-testid="time-dur"></span></div></div>' +
      '<div class="controls"><button class="ic tg' + (E.shuffle ? ' on' : '') + '" data-p="shuffle" aria-pressed="' + E.shuffle + '" aria-label="Shuffle" data-testid="np-shuffle">' + icon('shuffle', 21) + '</button>' +
      '<button class="ic xl" data-p="prev" aria-label="Previous" data-testid="np-prev">' + icon('prev', 34) + '</button>' +
      '<button class="play-btn lg" data-p="toggle" aria-label="' + (E.isPlaying ? 'Pause' : 'Play') + '" data-testid="np-toggle">' + icon(E.isPlaying ? 'pause' : 'play', 34) + '</button>' +
      '<button class="ic xl" data-p="next" aria-label="Next" data-testid="np-next">' + icon('next', 34) + '</button>' +
      '<button class="ic tg' + (E.repeat !== 'off' ? ' on' : '') + '" data-p="repeat" aria-label="Repeat ' + E.repeat + '" data-repeat="' + E.repeat + '" data-testid="np-repeat">' + icon('repeat', 21) + (E.repeat === 'one' ? '<b class="rep1">1</b>' : '') + '</button></div>' +
      '<div class="np-tools"><button class="chip" data-p="speed" data-testid="np-speed">' + icon('speed', 16) + '<span>' + E.rate + '×</span></button>' +
      '<button class="chip' + (E.sleep !== 'off' ? ' on' : ' icon-sm') + '" data-p="sleep" data-testid="np-sleep" aria-label="Sleep timer">' + icon('timer', 16) + '<span>' + sleepLbl + '</span></button>' +
      '<button class="chip' + (off ? ' on' : '') + '" data-p="dl" data-testid="np-download">' + (dl ? '<span class="spinner"></span><span>Saving…</span>' : icon(off ? 'check' : 'download', 16) + '<span>' + (off ? 'Offline' : 'Download') + '</span>') + '</button>' +
      '<button class="chip icon-sm" data-p="more" data-testid="np-more" aria-label="More">' + icon('more', 16) + '<span>More</span></button></div>';
  };

  const panelHtml = () => {
    const t = E.track;
    const seg = '<div class="seg" role="tablist">' + [['lyrics', 'Lyrics'], ['style', 'Style'], ['queue', 'Up Next'], ['notes', 'Notes']].map(([id, l]) => '<button role="tab" class="' + (panel === id ? 'on' : '') + '" data-panel="' + id + '" data-testid="panel-' + id + '" aria-selected="' + (panel === id) + '">' + l + '</button>').join('') + '</div>';
    let body = '';
    if (panel === 'lyrics') {
      const lines = String(t.lyrics || '').split(/\r?\n/);
      body = t.lyrics ? '<div class="lyrics" data-testid="lyrics">' + lines.map((l) => l.trim() === '' ? '<div class="lyr-gap"></div>' : isSectionHeader(l) ? (() => { const inner = l.trim().replace(/^\[|\]$/g, ''); return inner.length <= 26 && !/:/.test(inner) ? '<p class="lyr-h" dir="auto">' + escapeHtml(inner) + '</p>' : '<p class="lyr-dir" dir="auto">' + escapeHtml(inner) + '</p>'; })() : '<p class="lyr" dir="auto">' + escapeHtml(l) + '</p>').join('') + '</div>' : '<div class="empty small"><p>No lyrics for this song.</p></div>';
    } else if (panel === 'style') {
      const st = String(t.style || '').trim();
      body = st ? '<div class="style-note" data-testid="style-note"><div class="style-bar"><button class="chip style-copy" data-p="copy-style" data-testid="style-copy">Copy</button></div><p class="style-text" dir="auto">' + escapeHtml(st) + '</p></div>' : '<div class="empty small" data-testid="style-empty"><p>No style note for this song.</p></div>';
    } else if (panel === 'queue') {
      const up = E.upNext();
      body = '<div class="queue" data-testid="queue-list">' + (up.length ? up.map((id, i) => { const q = ctx.store.byId.get(id); if (!q) return ''; return '<div class="q-row" data-testid="queue-row"><button class="q-main" data-q="' + (E.index + 1 + i) + '">' + artHtml(q, 'xs') + '<span class="q-t" dir="auto">' + escapeHtml(q.title) + '</span><span class="q-d">' + escapeHtml(q.durationText || '') + '</span></button><button class="ic" data-qrm="' + (E.index + 1 + i) + '" aria-label="Remove from queue">' + icon('x', 16) + '</button></div>'; }).join('') : '<div class="empty small"><p>' + (E.repeat === 'all' ? 'Repeat is on — the queue starts over.' : 'Nothing queued. Add songs with “Play Next”.') + '</p></div>') + '</div>';
    } else {
      body = '<textarea class="notes field" dir="auto" placeholder="Notes about this song — synced across your devices" data-testid="notes">' + escapeHtml(ctx.store.stats(t.fileId).notes) + '</textarea><p class="muted small">Saved automatically.</p>';
    }
    return seg + '<div class="panel-body">' + body + '</div>';
  };

  const renderSheet = (full = false) => {
    if (!sheetOpen) return;
    const t = E.track;
    if (!t) { if (!E.current) closeSheet(); return; } // a song being deleted, with the next one already on its way, keeps Now Playing open
    if (!sheet.querySelector('.sheet-panel')) {
      sheet.innerHTML = '<div class="sheet-back" data-p="close"></div><div class="sheet-panel" role="dialog" aria-label="Now Playing" data-testid="now-playing"><div class="sheet-glow"></div><button class="grab" data-p="close" aria-label="Close Now Playing" data-testid="sheet-close">' + icon('chevronDown', 26) + '</button><div class="np-grid"><section class="np-main"></section><section class="np-side"></section></div></div>';
    }
    sheet.querySelector('.sheet-glow').setAttribute('style', artHtml(t).match(/style="([^"]*)"/)[1]);
    if (!dragging) { const html = controlsHtml(); if (html !== lastControls) { lastControls = html; sheet.querySelector('.np-main').innerHTML = html; updateTime(); } }
    const side = sheet.querySelector('.np-side');
    const editingNotes = panel === 'notes' && document.activeElement && document.activeElement.matches('[data-testid="notes"]');
    const sig = t.fileId + '|' + (t.lyrics || '').length + '|' + (t.lyrics || '').slice(0, 40) + '|' + (t.style || '').length + '|' + (t.style || '').slice(0, 40); // an edit to the lyrics refreshes the panel
    if (full || panelTrack !== sig || panel === 'queue') { if (!editingNotes || panelTrack !== sig) { side.innerHTML = panelHtml(); panelTrack = sig; } }
  };

  const openSheet = (p) => { if (!E.track) return; if (p) panel = p; sheetOpen = true; sheet.hidden = false; document.body.classList.add('sheet-open'); renderSheet(true); requestAnimationFrame(() => sheet.classList.add('in')); };
  const closeSheet = () => { sheetOpen = false; sheet.classList.remove('in'); document.body.classList.remove('sheet-open'); setTimeout(() => { if (!sheetOpen) { sheet.hidden = true; sheet.innerHTML = ''; panelTrack = null; lastControls = ''; } }, 260); };

  const updateTime = () => {
    const d = E.duration || 0, c = E.currentTime;
    const p = d ? Math.min(100, (c / d) * 100) : 0;
    const mp = mini.querySelector('.mini-prog i'); if (mp) mp.style.width = p + '%';
    if (sheetOpen && !dragging) {
      const r = sheet.querySelector('[data-testid="seek"]');
      if (r) { r.max = (d || 1).toFixed(2); r.value = c.toFixed(2); r.style.setProperty('--p', p + '%'); }
      const tc = sheet.querySelector('[data-testid="time-cur"]'); if (tc) tc.textContent = formatDuration(c);
      const td = sheet.querySelector('[data-testid="time-dur"]'); if (td) td.textContent = formatDuration(d);
    }
  };

  const act = (p, el) => {
    const t = E.track; if (!t && p !== 'close') return;
    switch (p) {
      case 'open': openSheet(); break;
      case 'close': closeSheet(); break;
      case 'queue': openSheet('queue'); break;
      case 'toggle': E.toggle(); break;
      case 'next': E.next(); break;
      case 'prev': E.prev(); break;
      case 'shuffle': E.toggleShuffle(); break;
      case 'repeat': E.cycleRepeat(); break;
      case 'like': ctx.actions.toggleLike(t.fileId); break;
      case 'upmaster': ctx.actions.upmasterSong && ctx.actions.upmasterSong(t.fileId); break;
      case 'dl': ctx.actions.toggleDownload(t.fileId); break;
      case 'copy-style': {
        const text = String(t.style || '').trim(); if (!text) break;
        const btn = el.closest('[data-p="copy-style"]') || el;
        const done = (ok) => { btn.textContent = ok ? 'Copied' : 'Copy failed'; clearTimeout(btn._t); btn._t = setTimeout(() => { btn.textContent = 'Copy'; }, 1500); };
        copyText(text).then(done);
        break;
      }
      case 'more': ctx.actions.trackMenu(el, t.fileId, {}); break;
      case 'speed': menu(el, SPEEDS.map((s) => ({ id: String(s), label: s + '×', checked: s === E.rate, testid: 'speed-' + s })), (v) => E.setRate(Number(v)), { testid: 'speed-menu', align: 'start' }); break;
      case 'sleep': menu(el, SLEEP_OPTIONS.map((s) => ({ id: s.id, label: s.label, checked: s.id === E.sleep, testid: 'sleep-' + s.id })), (v) => E.setSleep(v), { testid: 'sleep-menu', align: 'start' }); break;
    }
  };
  const onClick = (e) => {
    const r = e.target.closest('[data-act="rate"]');
    if (r && E.track) { ctx.actions.rate(E.track.fileId, Number(r.dataset.v)); return; }
    const pb = e.target.closest('[data-panel]'); if (pb) { panel = pb.dataset.panel; renderSheet(true); return; }
    const q = e.target.closest('[data-q]'); if (q) { E.jumpTo(Number(q.dataset.q)); return; }
    const qr = e.target.closest('[data-qrm]'); if (qr) { E.removeFromQueue(Number(qr.dataset.qrm)); return; }
    const b = e.target.closest('[data-p]'); if (b) act(b.dataset.p, b);
  };
  mini.addEventListener('click', onClick);
  sheet.addEventListener('click', onClick);
  // Double-tap the big title to edit the song.
  const titleTap = makeDoubleTap();
  sheet.addEventListener('click', (e) => {
    if (!e.target.closest('[data-testid="np-title"]') || !E.track || !ctx.actions.editSong || (ctx.session && !canEditLibrary(ctx.session))) return;
    if (titleTap(E.track.fileId)) ctx.actions.editSong(E.track.fileId);
  });
  sheet.addEventListener('input', (e) => {
    if (e.target.matches('[data-testid="seek"]')) { dragging = true; const d = E.duration || 0; e.target.style.setProperty('--p', (d ? e.target.value / d * 100 : 0) + '%'); const tc = sheet.querySelector('[data-testid="time-cur"]'); if (tc) tc.textContent = formatDuration(e.target.value); }
    if (e.target.matches('[data-testid="notes"]')) { clearTimeout(e.target._t); const id = E.track.fileId; const val = e.target.value; e.target._t = setTimeout(() => ctx.actions.setNotes(id, val), 400); }
  });
  sheet.addEventListener('change', (e) => { if (e.target.matches('[data-testid="seek"]')) { dragging = false; E.seek(Number(e.target.value)); } });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input,textarea,select')) return;
    if (e.key === 'Escape' && sheetOpen) closeSheet();
    if (e.code === 'Space' && E.track) { e.preventDefault(); E.toggle(); }
  });

  let lastId = null;
  E.addEventListener('change', () => { renderMini(); renderSheet(lastId !== E.currentId); lastId = E.currentId; ctx.refreshRows(); });
  E.addEventListener('time', updateTime);
  ctx.store.on('state', () => { renderMini(); renderSheet(false); });
  ctx.store.on('offline', () => { if (sheetOpen) renderSheet(false); });
  return { openSheet, closeSheet, renderMini };
}
