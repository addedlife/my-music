import { icon } from './icons.js';
import { $, $$, artHtml, menu, popover, closePopover, promptText, confirmBox, toast, downloadBlob, fmtBytes, timeAgo, artStyle } from './components.js';
import { VirtualList, trackRowHtml, bindRowActions } from './trackList.js';
import { escapeHtml, formatLongDuration, formatDuration, shortModel } from '../utils/normalize.js';
import { filterTracks, sortTracks, SORTS, defaultFilters, activeFilterCount, SMART_VIEWS, smartViewTracks, styleKeywords } from '../library/query.js';
import { livePlaylists, getTrackStats } from '../state/crdt.js';
import * as idb from '../storage/idb.js';

// ---------------- shared track list view ----------------
function listView(ctx, root, { title, subtitle = '', back = false, headerExtra = '', getTracks, removable = false, onRemove, onMove, isEditing = () => false, actionsHtml = '', emptyHtml = '' }) {
  root.innerHTML = '<div class="scroller" data-testid="view-scroller"><header class="vhead">' +
    (back ? '<button class="back" data-testid="back">' + icon('chevronLeft', 20) + '<span>Playlists</span></button>' : '') +
    '<div class="title-row"><h1 dir="auto" data-testid="view-title">' + escapeHtml(title) + '</h1><span class="count" data-testid="count"></span></div>' + headerExtra + '</header>' +
    '<div class="list-actions">' + '<button class="btn primary sm" data-la="play" data-testid="play-all">' + icon('play', 16) + 'Play</button><button class="btn tonal sm" data-la="shuffle" data-testid="shuffle-all">' + icon('shuffle', 16) + 'Shuffle</button>' + actionsHtml + '<span class="sub" data-testid="subtitle">' + escapeHtml(subtitle) + '</span></div>' +
    '<div class="tracks" data-testid="track-list"></div><div class="empty" hidden></div></div>';
  const scroller = $('.scroller', root);
  const host = $('.tracks', root);
  let items = [];
  const vl = new VirtualList({ scroller, host, renderRow: (t, i) => trackRowHtml(t, ctx, { removable, editing: isEditing(), index: i, total: items.length }) });
  bindRowActions(host, ctx, () => items, { onRemove, onMove });
  const update = () => {
    items = getTracks();
    vl.setItems(items);
    $('[data-testid="count"]', root).textContent = items.length + (items.length === 1 ? ' song' : ' songs');
    const em = $('.empty', root); em.hidden = items.length > 0; if (!em.hidden) em.innerHTML = typeof emptyHtml === 'function' ? emptyHtml() : emptyHtml;
    $('.list-actions', root).classList.toggle('dim', items.length === 0);
  };
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-la]'); if (!b || !items.length) return;
    const ids = items.map((t) => t.fileId);
    if (b.dataset.la === 'play') ctx.engine.playList(ids, 0, { shuffle: false });
    if (b.dataset.la === 'shuffle') ctx.engine.playList(ids, 0, { shuffle: true });
  });
  if (back) $('[data-testid="back"]', root).onclick = () => ctx.nav('playlists');
  return { update, refreshRows: () => vl.refresh(), destroy: () => vl.destroy(), scroller };
}

// ---------------- Library ----------------
export function libraryView(ctx, root) {
  const ui = ctx.ui.library;
  const pills = () => {
    const p = [['all', 'All'], ['liked', 'Liked'], ['unplayed', 'Unplayed'], ['offline', 'Offline'], ['rated', '4★ & up']];
    if (ctx.store.hasInstrumental) p.push(['instrumental', 'Instrumental']);
    const f = ui.filters;
    const on = { all: !f.liked && !f.unplayed && !f.offline && !f.minRating && !f.instrumental, liked: f.liked, unplayed: f.unplayed, offline: f.offline, rated: f.minRating >= 4, instrumental: f.instrumental };
    const adv = (f.model ? 1 : 0) + (f.archive ? 1 : 0);
    return '<div class="pills-q">' + p.map(([id, l]) => '<button class="pill' + (on[id] ? ' on' : '') + '" data-pill="' + id + '" data-testid="pill-' + id + '" aria-pressed="' + !!on[id] + '">' + l + '</button>').join('') + '</div>' +
      '<div class="pills-t"><button class="pill icon' + (adv ? ' on' : '') + '" data-testid="filters-btn" aria-label="More filters">' + icon('sliders', 16) + '<span class="pl-lbl">Filters</span>' + (adv ? '<b class="badge">' + adv + '</b>' : '') + '</button>' +
      '<button class="pill icon" data-testid="sort-btn" aria-label="Sort">' + icon('sort', 16) + '<span class="pl-lbl" data-testid="sort-label">' + SORTS.find((s) => s.id === ui.sort).label + '</span></button></div>';
  };
  const header = '<div class="search"><span class="s-ic">' + icon('search', 18) + '</span><input type="search" dir="auto" autocomplete="off" spellcheck="false" placeholder="Search songs, lyrics, styles" aria-label="Search" data-testid="search-input" value="' + escapeHtml(ui.query) + '"><button class="s-clear" data-testid="search-clear" aria-label="Clear search"' + (ui.query ? '' : ' hidden') + '>' + icon('x', 14) + '</button></div><div class="pills" data-testid="pills"></div>';
  const v = listView(ctx, root, {
    title: 'Library', headerExtra: header,
    actionsHtml: '<button class="btn tonal sm" data-testid="download-view" title="Save the songs shown here for offline">' + icon('download', 16) + 'Download</button>',
    getTracks: () => sortTracks(filterTracks(ctx.store.tracks, { query: ui.query, filters: ui.filters, stateTracks: ctx.store.state.tracks, offlineIds: ctx.store.offline, searchIndex: ctx.store.search }), ui.sort, ctx.store.state.tracks),
    emptyHtml: () => ctx.store.tracks.length ? '<div class="empty-ic">' + icon('search', 28) + '</div><h3>No matches</h3><p>Try a different word or clear your filters.</p><button class="btn tonal sm" data-testid="clear-filters">Clear search & filters</button>' : emptyLibraryHtml(ctx),
  });
  const pillsEl = $('.pills', root);
  const renderPills = () => { pillsEl.innerHTML = pills(); };
  renderPills();
  const input = $('[data-testid="search-input"]', root);
  const clearBtn = $('[data-testid="search-clear"]', root);
  let t;
  input.addEventListener('input', () => { clearTimeout(t); clearBtn.hidden = !input.value; t = setTimeout(() => { ui.query = input.value; v.update(); v.scroller.scrollTop = 0; }, 60); });
  clearBtn.onclick = () => { input.value = ''; ui.query = ''; clearBtn.hidden = true; v.update(); input.focus(); };
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-testid="clear-filters"]')) { ui.query = ''; input.value = ''; clearBtn.hidden = true; ui.filters = defaultFilters(); renderPills(); v.update(); return; }
    if (e.target.closest('[data-action="setup"]')) { ctx.actions.openSetup(); return; }
    if (e.target.closest('[data-action="demo"]')) { location.href = location.pathname + '?demo=1'; return; }
    if (e.target.closest('[data-testid="download-view"]')) { ctx.actions.downloadMany(ctx.actions.currentFilteredIds(), ui.query || activeFilterCount(ui.filters) ? 'this search & filter' : 'all'); return; }
    const p = e.target.closest('[data-pill]');
    if (p) {
      const f = ui.filters; const id = p.dataset.pill;
      if (id === 'all') { Object.assign(f, { liked: false, unplayed: false, offline: false, minRating: 0, instrumental: false }); }
      else if (id === 'rated') f.minRating = f.minRating >= 4 ? 0 : 4;
      else f[id] = !f[id];
      renderPills(); v.update(); return;
    }
    const fb = e.target.closest('[data-testid="filters-btn"]');
    if (fb) { openFilters(fb); return; }
    const sb = e.target.closest('[data-testid="sort-btn"]');
    if (sb) menu(sb, SORTS.map((s) => ({ id: s.id, label: s.label, checked: s.id === ui.sort, testid: 'sort-' + s.id })), (id) => { ui.sort = id; renderPills(); v.update(); }, { testid: 'sort-menu' });
  });
  function openFilters(anchor) {
    const f = ui.filters;
    const opt = (vals, cur, fmt = (x) => x) => '<option value="">All</option>' + vals.map((x) => '<option value="' + escapeHtml(x) + '"' + (x === cur ? ' selected' : '') + '>' + escapeHtml(fmt(x)) + '</option>').join('');
    const el = popover(anchor, '<div class="filters-pop"><h4>Filters</h4>' +
      '<label>Model<select class="field" data-f="model" data-testid="filter-model">' + opt(ctx.store.models, f.model, shortModel) + '</select></label>' +
      '<label>Archive<select class="field" data-f="archive" data-testid="filter-archive">' + opt(ctx.store.archives, f.archive) + '</select></label>' +
      '<label>Minimum rating<select class="field" data-f="minRating" data-testid="filter-rating"><option value="0">Any</option>' + [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '"' + (n === f.minRating ? ' selected' : '') + '>' + '★'.repeat(n) + (n < 5 ? ' & up' : '') + '</option>').join('') + '</select></label>' +
      '<div class="fp-actions"><button class="btn ghost sm" data-testid="filters-reset">Reset all</button><button class="btn primary sm" data-testid="filters-done">Done</button></div></div>', { testid: 'filters-pop', cls: 'pad' });
    if (!el) return;
    el.addEventListener('change', (e) => { const s = e.target.closest('[data-f]'); if (!s) return; f[s.dataset.f] = s.dataset.f === 'minRating' ? Number(s.value) : s.value; renderPills(); v.update(); });
    el.querySelector('[data-testid="filters-reset"]').onclick = () => { ui.filters = defaultFilters(); renderPills(); v.update(); closePopover(); };
    el.querySelector('[data-testid="filters-done"]').onclick = () => closePopover();
  }
  v.update();
  return { ...v, onLibrary: () => { renderPills(); v.update(); }, onState: () => v.update(), onOffline: () => (ui.filters.offline ? v.update() : v.refreshRows()) };
}

function emptyLibraryHtml(ctx) {
  return '<div class="empty-ic">' + icon('cloud', 30) + '</div><h3>Connect your music</h3><p>Link the Google Drive folder that holds your MP3s and library-index.json. Nothing is uploaded anywhere else.</p><div class="row-btns"><button class="btn primary" data-action="setup" data-testid="empty-setup">Set up Google Drive</button><button class="btn tonal" data-action="demo">Try the demo</button></div>';
}

// ---------------- Playlists ----------------
export function playlistsView(ctx, root) {
  const det = ctx.ui.playlistDetail;
  if (det) return playlistDetail(ctx, root, det);
  const render = () => {
    const pls = livePlaylists(ctx.store.state);
    const svCount = (id) => smartViewTracks(id, ctx.store.tracks, ctx.store.state, ctx.store.offline).length;
    root.innerHTML = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Playlists</h1><button class="btn primary sm" data-testid="new-playlist">' + icon('plus', 16) + 'New Playlist</button></div></header>' +
      '<section class="sec"><h2 class="sec-h">Smart Views</h2><div class="cards">' + SMART_VIEWS.map((s, i) => '<button class="card smart" data-smart="' + s.id + '" data-testid="smart-' + s.id + '" style="--c' + '">' + '<span class="card-ic sv' + i + '">' + icon(s.icon, 22) + '</span><span class="card-t">' + s.name + '</span><span class="card-s">' + (svCount(s.id) === 1 ? '1 song' : svCount(s.id) + ' songs') + ' · ' + s.desc + '</span></button>').join('') + '</div></section>' +
      '<section class="sec"><h2 class="sec-h">Your Playlists</h2>' + (pls.length ? '<div class="pl-list">' + pls.map((p) => {
        const first = ctx.store.byId.get(p.trackIds[0]);
        return '<div class="pl-row" data-pl="' + escapeHtml(p.id) + '" data-testid="playlist-row"><button class="pl-open" data-open="' + escapeHtml(p.id) + '">' + (first ? artHtml(first, 'md') : '<div class="art md" style="' + artStyle({ fileId: p.id }) + '">' + icon('playlist', 22) + '</div>') + '<span class="pl-meta"><span class="pl-name" dir="auto">' + escapeHtml(p.name) + '</span><span class="pl-sub">' + p.trackIds.length + ' songs</span></span></button><button class="ic" data-plplay="' + escapeHtml(p.id) + '" aria-label="Play playlist">' + icon('play', 18) + '</button><button class="ic" data-plmore="' + escapeHtml(p.id) + '" aria-label="Playlist options" data-testid="playlist-more">' + icon('more', 19) + '</button></div>';
      }).join('') + '</div>' : '<div class="empty small"><p>No playlists yet. Create one, or add songs from any song’s ⋯ menu.</p></div>') + '</section></div>';
  };
  render();
  root.onclick = async (e) => {
    if (e.target.closest('[data-testid="new-playlist"]')) { const p = await ctx.actions.newPlaylist(); if (p) render(); return; }
    const s = e.target.closest('[data-smart]'); if (s) { ctx.nav('playlists', { kind: 'smart', id: s.dataset.smart }); return; }
    const o = e.target.closest('[data-open]'); if (o) { ctx.nav('playlists', { kind: 'custom', id: o.dataset.open }); return; }
    const pp = e.target.closest('[data-plplay]'); if (pp) { const p = ctx.store.state.playlists[pp.dataset.plplay]; if (p && p.trackIds.length) ctx.engine.playList(p.trackIds.filter((id) => ctx.store.byId.has(id)), 0, { shuffle: false }); return; }
    const m = e.target.closest('[data-plmore]'); if (m) { ctx.actions.playlistMenu(m, m.dataset.plmore, render); }
  };
  return { onState: render, onLibrary: render, onOffline: render };
}

function playlistDetail(ctx, root, det) {
  const isSmart = det.kind === 'smart';
  const sv = isSmart ? SMART_VIEWS.find((s) => s.id === det.id) : null;
  const pl = () => ctx.store.state.playlists[det.id];
  if (!isSmart && (!pl() || pl().deletedAt)) { ctx.ui.playlistDetail = null; return playlistsView(ctx, root); }
  const getTracks = () => isSmart ? smartViewTracks(det.id, ctx.store.tracks, ctx.store.state, ctx.store.offline) : pl().trackIds.map((id) => ctx.store.byId.get(id)).filter(Boolean);
  let editing = false;
  const v = listView(ctx, root, {
    title: isSmart ? sv.name : pl().name, subtitle: isSmart ? sv.desc : '', back: true, removable: !isSmart, getTracks,
    isEditing: () => editing,
    onRemove: (id) => { ctx.actions.removeFromPlaylist(det.id, id); },
    onMove: (from, to) => { ctx.actions.moveInPlaylist(det.id, from, to); },
    actionsHtml: '<button class="btn tonal sm" data-testid="download-list">' + icon('download', 16) + 'Download</button>' + (isSmart ? '' : '<button class="btn tonal sm" data-testid="edit-playlist" aria-pressed="false">' + icon('edit', 16) + '<span>Edit</span></button><button class="ic" data-testid="detail-more" aria-label="Playlist options">' + icon('more', 19) + '</button>'),
    emptyHtml: '<h3>Nothing here yet</h3><p>' + (isSmart ? 'Songs show up here automatically as you listen, rate and download.' : 'Add songs from the Library with the ⋯ menu.') + '</p>',
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-testid="download-list"]')) ctx.actions.downloadMany(getTracks().map((t) => t.fileId), 'playlist');
    const m = e.target.closest('[data-testid="detail-more"]'); if (m) ctx.actions.playlistMenu(m, det.id, () => ctx.rerender());
    const ed = e.target.closest('[data-testid="edit-playlist"]');
    if (ed) { editing = !editing; ed.setAttribute('aria-pressed', String(editing)); ed.classList.toggle('on', editing); ed.querySelector('span').textContent = editing ? 'Done' : 'Edit'; root.querySelector('.scroller').classList.toggle('editing', editing); v.refreshRows(); }
  });
  v.update();
  return { ...v, onState: () => { if (!isSmart && (!pl() || pl().deletedAt)) { ctx.nav('playlists'); return; } if (!isSmart) $('[data-testid="view-title"]', root).textContent = pl().name; v.update(); }, onLibrary: () => v.update(), onOffline: () => (det.id === 'offline' ? v.update() : v.refreshRows()) };
}

// ---------------- Metrics ----------------
export function computeMetrics(ctx) {
  const { tracks, state, offline } = ctx.store;
  let plays = 0, listen = 0, rated = 0, ratingSum = 0, liked = 0, skips = 0;
  const hist = [0, 0, 0, 0, 0];
  const per = [];
  const byModel = new Map(), byArchive = new Map(), byStyle = new Map();
  const bump = (m, k, p) => { const o = m.get(k) || { songs: 0, plays: 0 }; o.songs++; o.plays += p; m.set(k, o); };
  for (const t of tracks) {
    const s = getTrackStats(state.tracks[t.fileId]);
    plays += s.plays; listen += s.listenSec; skips += s.skips;
    if (s.rating) { rated++; ratingSum += s.rating; hist[s.rating - 1]++; }
    if (s.liked) liked++;
    per.push({ t, s });
    bump(byModel, shortModel(t.model) || 'Unknown', s.plays);
    bump(byArchive, t.archive || 'Unknown', s.plays);
    for (const k of styleKeywords(t.style)) bump(byStyle, k, s.plays);
  }
  const top = per.filter((x) => x.s.plays > 0).sort((a, b) => b.s.plays - a.s.plays || b.s.listenSec - a.s.listenSec).slice(0, 10);
  const sortMap = (m) => [...m.entries()].sort((a, b) => b[1].songs - a[1].songs || b[1].plays - a[1].plays);
  return { plays, listen, rated, avg: rated ? ratingSum / rated : 0, liked, skips, offline: offline.size, total: tracks.length, hist, top, per, byModel: sortMap(byModel), byArchive: sortMap(byArchive).sort((a, b) => String(b[0]).localeCompare(String(a[0]))), byStyle: sortMap(byStyle).slice(0, 8) };
}

export function metricsCsv(ctx) {
  const m = computeMetrics(ctx);
  const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['Title', 'Song ID', 'Archive', 'Model', 'Rating', 'Liked', 'Plays', 'Skips', 'Listen Minutes', 'Last Played', 'Offline']];
  for (const { t, s } of m.per) rows.push([t.title, t.songId, t.archive, shortModel(t.model), s.rating || '', s.liked ? 'Yes' : 'No', s.plays, s.skips, (s.listenSec / 60).toFixed(1), s.lastPlayed ? new Date(s.lastPlayed).toISOString() : '', ctx.store.offline.has(t.fileId) ? 'Yes' : 'No']);
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

export function metricsView(ctx, root) {
  const render = () => {
    const m = computeMetrics(ctx);
    const maxH = Math.max(1, ...m.hist);
    const bars = (list, key) => { const mx = Math.max(1, ...list.map(([, o]) => o.songs)); return list.map(([k, o]) => '<div class="bk"><span class="bk-l" dir="auto">' + escapeHtml(k) + '</span><span class="bk-bar"><i style="width:' + (o.songs / mx * 100).toFixed(1) + '%"></i></span><span class="bk-v">' + o.songs + '<small> · ' + o.plays + ' plays</small></span></div>').join('') || '<p class="muted">No data yet.</p>'; };
    const hist = (ctx.store.state.recentHistory || []).slice(0, 25);
    root.innerHTML = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Metrics</h1><button class="btn tonal sm" data-testid="export-csv">' + icon('download', 16) + 'Export CSV</button></div></header>' +
      '<div class="stat-grid">' +
      stat('Total plays', m.plays, 'total-plays') + stat('Listening time', formatLongDuration(m.listen), 'listen-time') + stat('Rated', m.rated + '<small> · avg ' + (m.avg ? m.avg.toFixed(1) : '–') + '★</small>', 'rated') + stat('Liked', m.liked, 'liked') + stat('Offline', m.offline + '<small> / ' + m.total + '</small>', 'offline') + '</div>' +
      '<div class="m-grid">' +
      '<section class="panel"><h2 class="sec-h">Ratings</h2><div class="hist" data-testid="rating-hist">' + [5, 4, 3, 2, 1].map((n) => '<div class="h-row"><span class="h-l">' + n + '★</span><span class="h-bar"><i style="width:' + (m.hist[n - 1] / maxH * 100).toFixed(1) + '%"></i></span><span class="h-v">' + m.hist[n - 1] + '</span></div>').join('') + '</div></section>' +
      '<section class="panel"><h2 class="sec-h">Top 10 Most Played</h2>' + (m.top.length ? '<ol class="top" data-testid="top-list">' + m.top.map(({ t, s }, i) => '<li><span class="top-n">' + (i + 1) + '</span>' + artHtml(t, 'xs') + '<span class="top-t" dir="auto">' + escapeHtml(t.title) + '</span><span class="top-v">' + s.plays + '</span></li>').join('') + '</ol>' : '<p class="muted">Play some songs to see your top list.</p>') + '</section>' +
      '<section class="panel"><h2 class="sec-h">By Model</h2>' + bars(m.byModel) + '</section>' +
      '<section class="panel"><h2 class="sec-h">By Archive</h2>' + bars(m.byArchive) + '</section>' +
      '<section class="panel"><h2 class="sec-h">Top Styles</h2>' + bars(m.byStyle) + '</section>' +
      '<section class="panel"><h2 class="sec-h">Recent Listening</h2>' + (hist.length ? '<ul class="recent" data-testid="recent-list">' + hist.map((ev) => { const t = ctx.store.byId.get(ev.trackId); return '<li><span class="ev ' + ev.type + '">' + (ev.type === 'play' ? 'Played' : 'Skipped') + '</span><span class="top-t" dir="auto">' + escapeHtml(t ? t.title : 'Removed song') + '</span><span class="muted">' + timeAgo(ev.at) + '</span></li>'; }).join('') + '</ul>' : '<p class="muted">Nothing yet.</p>') + '</section>' +
      '</div></div>';
  };
  render();
  root.onclick = (e) => {
    if (e.target.closest('[data-testid="export-csv"]')) { downloadBlob('listening-metrics-' + new Date().toISOString().slice(0, 10) + '.csv', new Blob([metricsCsv(ctx)], { type: 'text/csv;charset=utf-8' })); toast('Metrics CSV exported'); }
  };
  return { onState: render, onLibrary: render, onOffline: render };
}
function stat(label, value, id) { return '<div class="stat" data-testid="stat-' + id + '"><span class="stat-l">' + label + '</span><span class="stat-v">' + value + '</span></div>'; }

// ---------------- Offline & Sync ----------------
export function offlineView(ctx, root) {
  const render = async () => {
    const sync = ctx.sync.status; const ad = ctx.adapter;
    const prog = ctx.downloads.progress();
    const [est, lru, persisted, pinnedBytes] = await Promise.all([idb.storageEstimate(), idb.lruInfo(), idb.isPersisted(), idb.pinnedSize()]);
    const pct = est.quota ? Math.min(100, (est.usage / est.quota) * 100) : 0;
    const conn = ad.kind === 'mock' ? '<span class="dot ok"></span>Demo library (no Google account)' : !ad.isConfigured() ? '<span class="dot"></span>Not set up' : ad.hasValidToken() ? '<span class="dot ok"></span>Connected to Google Drive' : '<span class="dot warn"></span>Signed out — your library still works offline';
    const syncLabel = { idle: 'Not synced yet', ok: 'Up to date', syncing: sync.message || 'Syncing…', error: 'Error: ' + sync.message, auth: 'Reconnect to sync', offline: 'Offline — will sync later' }[sync.state] || '';
    const dlPct = prog.total ? ((prog.done + prog.failed) / prog.total) * 100 : 0;
    root.innerHTML = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Offline & Sync</h1></div></header><div class="o-grid">' +
      '<section class="panel"><h2 class="sec-h">' + icon('cloud', 18) + 'Google Drive</h2><p class="conn" data-testid="conn-status">' + conn + '</p><div class="row-btns">' +
        (ad.kind !== 'mock' && ad.isConfigured() && !ad.hasValidToken() ? '<button class="btn primary sm" data-o="connect" data-testid="connect">Connect Google Drive</button>' : '') +
        (ad.kind !== 'mock' && ad.hasValidToken() ? '<button class="btn ghost sm" data-o="disconnect">Sign out</button>' : '') +
        '<button class="btn tonal sm" data-o="setup" data-testid="open-setup">' + icon('settings', 16) + 'Setup</button></div></section>' +
      '<section class="panel"><h2 class="sec-h">' + icon('sync', 18) + 'Sync</h2><p data-testid="sync-status"><b>' + escapeHtml(syncLabel) + '</b><br><span class="muted">Last synced ' + timeAgo(sync.lastSyncAt) + ' · ratings, plays & playlists sync through player-state.json in your Drive folder.</span></p><div class="row-btns"><button class="btn primary sm" data-o="sync" data-testid="sync-now">Sync Now</button><button class="btn tonal sm" data-o="newfiles" data-testid="sync-new">Sync New Files</button></div></section>' +
      '<section class="panel span2"><h2 class="sec-h">' + icon('download', 18) + 'Downloads</h2><p class="muted"><b data-testid="offline-count">' + ctx.store.offline.size + '</b> of ' + ctx.store.tracks.length + ' songs saved on this device (' + fmtBytes(pinnedBytes) + ').</p>' +
        '<div class="progress' + (prog.running ? ' live' : '') + '" data-testid="dl-progress"><i style="width:' + dlPct.toFixed(1) + '%"></i></div><p class="muted small" data-testid="dl-status">' + (prog.running ? 'Downloading ' + (prog.done + prog.failed) + ' of ' + prog.total + '…' : prog.total ? 'Finished: ' + prog.done + ' saved' + (prog.failed ? ', ' + prog.failed + ' failed' : '') : 'Idle') + (prog.error ? ' — ' + escapeHtml(prog.error) : '') + '</p>' +
        '<div class="row-btns"><button class="btn primary sm" data-o="dl-all" data-testid="dl-all">Download All</button><button class="btn tonal sm" data-o="dl-filtered" data-testid="dl-filtered">Download Library View (' + ctx.actions.currentFilteredIds().length + ')</button><button class="btn tonal sm" data-o="dl-top" data-testid="dl-top">Download Top Rated</button>' + (prog.running ? '<button class="btn ghost sm" data-o="dl-cancel" data-testid="dl-cancel">Cancel</button>' : '') + '<button class="btn danger-ghost sm" data-o="dl-clear" data-testid="dl-clear">Remove All Downloads</button></div>' +
        '<p class="muted small" data-testid="dl-filtered-note">Library View uses the search and filters set on the Library tab: <b>' + escapeHtml(ctx.actions.filterSummary()) + '</b></p></section>' +
      '<section class="panel"><h2 class="sec-h">Storage</h2><div class="meter" data-testid="storage-meter"><i style="width:' + pct.toFixed(1) + '%"></i></div><p class="muted small">' + fmtBytes(est.usage) + ' used of ' + fmtBytes(est.quota) + ' available to this app' + (persisted ? ' · protected from cleanup' : '') + '</p>' + (persisted ? '' : '<div class="row-btns"><button class="btn tonal sm" data-o="persist">Keep downloads safe</button></div>') + '</section>' +
      '<section class="panel"><h2 class="sec-h">Auto-cache</h2><p class="muted small" data-testid="lru-info">The last ' + idb.LRU_MAX + ' songs you streamed stay cached for instant replay. Now: ' + lru.count + ' songs, ' + fmtBytes(lru.size) + '.</p><div class="row-btns"><button class="btn tonal sm" data-o="lru-clear" data-testid="lru-clear">Clear cache</button></div></section>' +
      '<section class="panel span2"><h2 class="sec-h">Backup</h2><p class="muted small">Export your ratings, play counts, notes and playlists as JSON, or import a backup (it merges, never overwrites).</p><div class="row-btns"><button class="btn tonal sm" data-o="export" data-testid="export-state">' + icon('download', 16) + 'Export State JSON</button><label class="btn tonal sm file-btn">' + icon('upload', 16) + 'Import State JSON<input type="file" accept="application/json,.json" data-testid="import-state" hidden></label></div></section>' +
      '</div></div>';
  };
  render();
  root.onclick = async (e) => {
    const b = e.target.closest('[data-o]'); if (!b) return;
    const a = b.dataset.o; const A = ctx.actions;
    if (a === 'connect') A.connect();
    else if (a === 'disconnect') { ctx.adapter.disconnect(); render(); }
    else if (a === 'setup') A.openSetup();
    else if (a === 'sync') A.syncNow();
    else if (a === 'newfiles') A.syncNewFiles();
    else if (a === 'dl-all') A.downloadMany(ctx.store.tracks.map((t) => t.fileId), 'all');
    else if (a === 'dl-filtered') A.downloadMany(A.currentFilteredIds(), 'filtered');
    else if (a === 'dl-top') A.downloadMany(smartViewTracks('top-rated', ctx.store.tracks, ctx.store.state, ctx.store.offline).map((t) => t.fileId), 'top rated');
    else if (a === 'dl-cancel') ctx.downloads.cancel();
    else if (a === 'dl-clear') { if (await confirmBox('Remove all downloads?', 'Songs stay in your Drive library; they just won’t play offline on this device.', { ok: 'Remove', danger: true })) { await ctx.downloads.clearAll(); toast('Downloads removed'); render(); } }
    else if (a === 'persist') { const ok = await idb.requestPersist(); toast(ok ? 'Downloads are protected' : 'Your browser decides storage protection automatically'); render(); }
    else if (a === 'lru-clear') { await idb.clearLru(); toast('Cache cleared'); render(); }
    else if (a === 'export') A.exportState();
  };
  root.onchange = (e) => { const i = e.target.closest('[data-testid="import-state"]'); if (i && i.files[0]) { ctx.actions.importState(i.files[0]).then(render); i.value = ''; } };
  return { onState: () => {}, onLibrary: render, onOffline: render, onSync: render, onDownloads: render };
}
