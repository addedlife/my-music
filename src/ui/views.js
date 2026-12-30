import { isAdminSession } from '../auth/roles.js';
import { icon } from './icons.js';
import { $, $$, artHtml, menu, popover, closePopover, promptText, confirmBox, modal, toast, downloadBlob, fmtBytes, timeAgo, artStyle } from './components.js';
import { VirtualList, trackRowHtml, stackRowHtml, stackHeaderHtml, bindRowActions, currentRowH } from './trackList.js';
import { buildStackedRows } from '../library/stacks.js';
import { createIndexRail } from './indexRail.js';
import { escapeHtml, formatLongDuration, formatDuration, shortModel, rowSource, SOURCE_FILTERS } from '../utils/normalize.js';
import { filterTracks, sortTracks, SORTS, defaultFilters, activeFilterCount, selectedModels, toggleModel, SMART_VIEWS, smartViewTracks, styleKeywords, librarySortOpts } from '../library/query.js';
import { trackAddedAt } from '../library/justAdded.js';
import { livePlaylists, getTrackStats } from '../state/crdt.js';
import { listeningMetrics } from '../library/metrics.js';
import * as idb from '../storage/idb.js';
import { APP_VERSION, releaseLabel } from '../version.js';
import { supportsFolderPicker, getSavedFolder, folderDisplayLabel, pickDownloadFolder, clearDownloadFolder, listFolderFiles } from '../drive/downloadFolder.js';
import { attachPullToRefresh } from './pullRefresh.js';
import { ACK_POLL_MS, ACK_WAIT_MS, POLL_MS, SEND_LOGS_PENDING, commandResultMessage, createExporterPoller, pendingLabel, readExporterHeartbeat, renderExporterPanel, sendLogsConfirmed, writeExporterCommand } from '../suno/exporter.js';
import { activeMusicManagerAccountName, getMusicManagerHook, getMusicManagerHookRecord } from '../upmaster/hook.js';
import { renderProxySignInPanel } from './proxySignIn.js';

// A view that rebuilds its HTML on background updates (sync, downloads, thumbnails, edits) must not throw the
// reader back to the top: remember the scroll position and put it back on the new scroller.
export function keepScroll(root, paint) {
  const before = root.querySelector('.scroller'); const top = before ? before.scrollTop : 0;
  paint();
  const after = root.querySelector('.scroller'); if (after && top) after.scrollTop = top;
}

// ---------------- shared track list view ----------------
function listView(ctx, root, { title, subtitle = '', back = false, headerExtra = '', getTracks, removable = false, onRemove, onMove, isEditing = () => false, isStacked = () => false, getExpandedStacks = () => null, onToggleStack = null, actionsHtml = '', emptyHtml = '', rail = null, showJustAdded = false }) {
  // rail: { mode(): 'letters' | 'scrub', label(track): string } puts the fast-scroll strip on the right.
  root.innerHTML = '<div class="scroller" data-testid="view-scroller"><header class="vhead">' +
    (back ? '<button class="back" data-testid="back">' + icon('chevronLeft', 20) + '<span>Playlists</span></button>' : '') +
    '<div class="title-row"><h1 dir="auto" data-testid="view-title">' + escapeHtml(title) + '</h1><span class="count" data-testid="count"></span>' + (title === 'Library' && ctx.session && ctx.session.provider !== 'drive-legacy' ? '<button type="button" class="hdr-user' + (isAdminSession(ctx.session) ? ' is-admin' : '') + '" data-testid="header-user" title="Signed in as ' + escapeHtml(ctx.session.email || ctx.session.displayName || '') + '">' + (isAdminSession(ctx.session) ? '<span class="hdr-user-shield" data-testid="header-user-shield" aria-label="Admin">' + icon('shield', 14) + '</span>' : '') + '<span class="hdr-user-name">' + escapeHtml(ctx.session.displayName || ctx.session.email || 'Signed in') + '</span></button>' : '') + '</div>' + headerExtra + '</header>' +
    '<div class="list-actions">' + '<button class="btn primary sm" data-la="play" data-testid="play-all">' + icon('play', 16) + 'Play</button><button class="btn tonal sm" data-la="shuffle" data-testid="shuffle-all">' + icon('shuffle', 16) + 'Shuffle</button>' + actionsHtml + '<span class="sub" data-testid="subtitle">' + escapeHtml(subtitle) + '</span></div>' +
    '<div class="tracks" data-testid="track-list"></div><div class="empty" hidden></div></div>';
  const scroller = $('.scroller', root);
  const host = $('.tracks', root);
  let items = [];
  let displayRows = [];
  let stackAnim = null;
  const activeAnim = () => (stackAnim && (Date.now() - stackAnim.at) < 440 ? stackAnim : null);
  const shiftFor = (i) => {
    const a = activeAnim();
    if (!a || !a.deltaPx) return 0;
    if (a.kind === 'expand' && i > a.endIdx) return -a.deltaPx;
    if (a.kind === 'collapse' && i > a.startIdx) return a.deltaPx;
    return 0;
  };
  const renderItem = (item, i) => {
    const a = activeAnim();
    const shiftY = shiftFor(i);
    if (item && item.kind === 'stack') {
      return stackRowHtml(item, ctx, { swoop: !!(a && a.kind === 'collapse' && a.key === item.key), shiftY });
    }
    if (item && item.kind === 'stack-header') {
      return stackHeaderHtml(item, { swoop: !!(a && a.kind === 'expand' && a.key === item.key), shiftY });
    }
    const t = item && item.kind === 'track' ? item.track : item;
    return trackRowHtml(t, ctx, {
      removable,
      editing: isEditing(),
      index: i,
      total: items.length,
      showJustAdded,
      inStack: !!(item && item.inStack),
      inStackLast: !!(item && item.inStackLast),
      stackIndex: (item && item.stackIndex) || 0,
      swoop: !!(item && item.inStack && a && a.kind === 'expand' && a.key === item.stackKey),
      shiftY,
    });
  };
  const vl = new VirtualList({ scroller, host, renderRow: renderItem });
  bindRowActions(host, ctx, () => items, { onRemove, onMove });
  const az = rail ? createIndexRail({ root, scroller, host, rowHeight: currentRowH(), getItems: () => displayRows, isActive: () => true, mode: rail.mode, labelFor: rail.label }) : null;
  const update = () => {
    items = getTracks();
    let stackCount = 0;
    if (isStacked() && !isEditing()) {
      const built = buildStackedRows(items, getExpandedStacks());
      displayRows = built.rows;
      stackCount = built.stackCount;
    } else {
      displayRows = items;
    }
    vl.setItems(displayRows);
    if (az) az.update();
    const baseCount = items.length + (items.length === 1 ? ' song' : ' songs');
    $('[data-testid="count"]', root).textContent = isStacked() && stackCount ? baseCount + ' · ' + stackCount + (stackCount === 1 ? ' stack' : ' stacks') : baseCount;
    const em = $('.empty', root); em.hidden = items.length > 0; if (!em.hidden) em.innerHTML = typeof emptyHtml === 'function' ? emptyHtml() : emptyHtml;
    $('.list-actions', root).classList.toggle('dim', items.length === 0);
  };
  host.addEventListener('click', (e) => {
    const playBtn = e.target.closest('[data-stack-play]');
    if (playBtn) {
      e.stopPropagation();
      const key = playBtn.dataset.stackPlay;
      const row = displayRows.find((r) => r && r.kind === 'stack' && r.key === key);
      if (row && row.tracks.length) {
        const curIn = row.tracks.some((t) => t.fileId === ctx.engine.currentId);
        if (curIn) ctx.engine.toggle();
        else ctx.engine.playList(row.tracks.map((t) => t.fileId), 0, { shuffle: false });
      }
      return;
    }
    const tog = e.target.closest('[data-stack-toggle]');
    if (tog && onToggleStack) {
      e.stopPropagation();
      const key = tog.dataset.stackToggle;
      const wasOpen = !!(getExpandedStacks && getExpandedStacks().has(key));
      const idx = displayRows.findIndex((r) => r && r.key === key && (r.kind === 'stack' || r.kind === 'stack-header'));
      const row = idx >= 0 ? displayRows[idx] : null;
      const count = row ? (row.count || 0) : 0;
      const deltaPx = Math.min(count * currentRowH(), 480);
      stackAnim = {
        key,
        kind: wasOpen ? 'collapse' : 'expand',
        startIdx: idx >= 0 ? idx : 0,
        endIdx: idx >= 0 ? idx + count : 0,
        deltaPx,
        at: Date.now(),
      };
      onToggleStack(key);
      update();
    }
  });
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-la]'); if (!b || !items.length) return;
    const ids = items.map((t) => t.fileId);
    if (b.dataset.la === 'play') ctx.engine.playList(ids, 0, { shuffle: false });
    if (b.dataset.la === 'shuffle') ctx.engine.playList(ids, 0, { shuffle: true });
  });
  if (back) $('[data-testid="back"]', root).onclick = () => ctx.nav('playlists');
  return { update, refreshRows: () => vl.refresh(), destroy: () => { if (az) az.destroy(); vl.destroy(); }, scroller };
}

// ---------------- Library ----------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// What the bubble says while you drag the strip under a non-title sort.
function scrubLabel(ctx, sort, t) {
  if (!t) return '';
  if (sort === 'newest' || sort === 'oldest') { const m = /^(\d{4})-(\d{2})/.exec(String(t.created || '')); return m ? MONTHS[Number(m[2]) - 1] + ' ' + m[1] : ''; }
  if (sort === 'uploaded') {
    const at = trackAddedAt(t, ctx.store.driveInfo);
    if (at) { const d = new Date(at); return MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }
    const m = /^(\d{4})-(\d{2})/.exec(String(t.created || '')); return m ? MONTHS[Number(m[2]) - 1] + ' ' + m[1] : '';
  }
  if (sort === 'rating') { const own = ctx.store.stats(t.fileId).rating; const comb = !!(ctx.ui && ctx.ui.showOwnerRatings && !ctx.ui.splitOwnerRatings && ctx.session && !isAdminSession(ctx.session)); const r = comb ? Math.max(own || 0, Number(t.mmRating) || 0) : own; return r ? r + '\u2605' : 'Unrated'; }
  if (sort === 'mmRating') { const r = Number(t.mmRating) || 0; return r ? r + '\u2605' : 'Unrated'; }
  if (sort === 'plays') { const p = ctx.store.stats(t.fileId).plays; return p + (p === 1 ? ' play' : ' plays'); }
  if (sort === 'duration') return t.durationText || '';
  return '';
}
export function libraryView(ctx, root) {
  const ui = ctx.ui.library;
  const isListenerUser = () => !!(ctx.session && !isAdminSession(ctx.session));
  const pills = () => {
    const showMm = isListenerUser() && !!ctx.ui.showOwnerRatings;
    const f = ui.filters;
    const hasAnyFilter = activeFilterCount(f) > 0;
    const p = [['all', 'All']];
    if (isListenerUser()) {
      p.push(['mm-ratings', 'Show MusicMan’s Ratings']);
    } else {
      p.push(['liked', 'Liked'], ['rated', '4★ & up']);
    }
    const on = {
      all: !hasAnyFilter,
      liked: f.liked,
      rated: f.minRating >= 4,
      'mm-ratings': showMm,
    };
    const adv = activeFilterCount(f);
    return '<div class="pills-q">' + p.map(([id, l]) => {
      const mmCls = id === 'mm-ratings' ? ' pill-mm' : '';
      return '<button class="pill' + mmCls + (on[id] ? ' on' : '') + '" data-pill="' + id + '" data-testid="pill-' + id + '" aria-pressed="' + !!on[id] + '">' + l + '</button>';
    }).join('') + '</div>' +
      '<div class="pills-t"><button class="pill icon' + (ui.stacked ? ' on' : '') + '" data-testid="stack-btn" aria-pressed="' + !!ui.stacked + '" aria-label="Stack songs by name" title="Stack songs with the same name">' + icon('layers', 16) + '<span class="pl-lbl">Stack</span></button>' +
      '<button class="pill icon' + (adv ? ' on' : '') + '" data-testid="filters-btn" aria-label="Filters">' + icon('sliders', 16) + '<span class="pl-lbl">Filters</span>' + (adv ? '<b class="badge">' + adv + '</b>' : '') + '</button>' +
      '<button class="pill icon" data-testid="sort-btn" aria-label="Sort">' + icon('sort', 16) + '<span class="pl-lbl" data-testid="sort-label">' + (((!showMm || !ctx.ui.splitOwnerRatings) && ui.sort === 'mmRating') ? (ui.sort = 'rating') : null, (SORTS.find((s) => s.id === ui.sort) || SORTS[0]).label) + '</span></button></div>';
  };
  const header = '<div class="search"><span class="s-ic">' + icon('search', 18) + '</span><input type="search" dir="auto" autocomplete="off" spellcheck="false" placeholder="Search songs, lyrics, styles" aria-label="Search" data-testid="search-input" value="' + escapeHtml(ui.query) + '"><button class="s-clear" data-testid="search-clear" aria-label="Clear search"' + (ui.query ? '' : ' hidden') + '>' + icon('x', 14) + '</button></div><div class="pills" data-testid="pills"></div>';
  if (!ui.expandedStacks) ui.expandedStacks = new Set();
  const v = listView(ctx, root, {
    title: 'Library', headerExtra: header, rail: { mode: () => (ui.sort === 'title' ? 'letters' : 'scrub'), label: (t) => scrubLabel(ctx, ui.sort, t) },
    actionsHtml: '<button class="btn tonal sm" data-testid="download-view" title="Save the songs shown here for offline">' + icon('download', 16) + 'Download</button>',
    getTracks: () => sortTracks(filterTracks(ctx.store.tracks, { query: ui.query, filters: ui.filters, stateTracks: ctx.store.state.tracks, offlineIds: ctx.store.offline, searchIndex: ctx.store.search }), ui.sort, ctx.store.state.tracks, { ...librarySortOpts(ctx.store), combineMmRatings: isListenerUser() && !!ctx.ui.showOwnerRatings && !ctx.ui.splitOwnerRatings }),
    emptyHtml: () => ctx.store.tracks.length ? '<div class="empty-ic">' + icon('search', 28) + '</div><h3>No matches</h3><p>Try a different word or clear your filters.</p><button class="btn tonal sm" data-testid="clear-filters">Clear search & filters</button>' : emptyLibraryHtml(ctx),
    showJustAdded: true,
    isStacked: () => !!ui.stacked,
    getExpandedStacks: () => ui.expandedStacks,
    onToggleStack: (key) => { if (ui.expandedStacks.has(key)) ui.expandedStacks.delete(key); else ui.expandedStacks.add(key); },
  });
  const ptr = attachPullToRefresh(v.scroller, {
    host: root,
    onRefresh: () => ctx.actions.refreshLibrary ? ctx.actions.refreshLibrary() : Promise.resolve(),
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
    if (e.target.closest('[data-testid="header-user"]')) { ctx.nav('offline'); return; }
    if (e.target.closest('[data-testid="clear-filters"]')) { ui.query = ''; input.value = ''; clearBtn.hidden = true; ui.filters = defaultFilters(); renderPills(); v.update(); return; }
    if (e.target.closest('[data-action="signin"]')) { ctx.actions.connect(); return; }
    if (e.target.closest('[data-action="demo"]')) { location.href = location.pathname + '?demo=1'; return; }
    if (e.target.closest('[data-testid="download-view"]')) { ctx.actions.downloadMany(ctx.actions.currentFilteredIds(), ui.query || activeFilterCount(ui.filters) ? 'this search & filter' : 'all'); return; }
    const p = e.target.closest('[data-pill]');
    if (p) {
      const f = ui.filters; const id = p.dataset.pill;
      if (id === 'mm-ratings') {
        const mmKey = 'dmp:showOwnerRatings:' + ((ctx.session && ctx.session.uid) || 'anon');
        if (ctx.ui.showOwnerRatings) {
          ctx.ui.showOwnerRatings = false;
          f.mmMinRating = 0;
          f.mmLiked = false;
          try { localStorage.setItem(mmKey, '0'); } catch {}
          renderPills(); v.update();
        } else {
          confirmBox('Show MusicMan’s Ratings', 'Show MusicMan’s ratings with blue stars and heart?', { ok: 'Yes', cancel: 'No' }).then((yes) => {
            if (!yes) return;
            ctx.ui.showOwnerRatings = true;
            try { localStorage.setItem(mmKey, '1'); } catch {}
            renderPills(); v.update();
            if (ctx.sync && ctx.sync.refreshIndex && ctx.store.tracks.length && !ctx.store.tracks.some((tr) => tr.mmRating || tr.mmLiked)) { ctx.sync.refreshIndex().catch(() => {}); }
          });
        }
        return;
      }
      if (id === 'all') { Object.assign(f, { liked: false, unplayed: false, unrated: false, offline: false, minRating: 0, mmMinRating: 0, mmLiked: false, instrumental: false }); }
      else if (id === 'rated') { f.minRating = f.minRating >= 4 ? 0 : 4; if (f.minRating) f.unrated = false; }
      else if (id === 'mm-rated') { f.mmMinRating = f.mmMinRating >= 4 ? 0 : 4; }
      else if (id === 'mm-liked') { f.mmLiked = !f.mmLiked; }
      else if (id === 'unrated') { f.unrated = !f.unrated; if (f.unrated) f.minRating = 0; }
      else f[id] = !f[id];
      renderPills(); v.update(); return;
    }
    const stb = e.target.closest('[data-testid="stack-btn"]');
    if (stb) { ui.stacked = !ui.stacked; if (!ui.stacked && ui.expandedStacks) ui.expandedStacks.clear(); renderPills(); v.update(); return; }
    const fb = e.target.closest('[data-testid="filters-btn"]');
    if (fb) { openFilters(fb); return; }
    const sb = e.target.closest('[data-testid="sort-btn"]');
    if (sb) menu(sb, SORTS.filter((s) => s.id !== 'mmRating' || (isListenerUser() && ctx.ui.showOwnerRatings && ctx.ui.splitOwnerRatings)).map((s) => ({ id: s.id, label: s.label, checked: s.id === ui.sort, testid: 'sort-' + s.id })), (id) => { ui.sort = id; renderPills(); v.update(); }, { testid: 'sort-menu' });
  });
  function openFilters(anchor) {
    const f = ui.filters;
    const opt = (vals, cur, fmt = (x) => x) => '<option value="">All</option>' + vals.map((x) => '<option value="' + escapeHtml(x) + '"' + (x === cur ? ' selected' : '') + '>' + escapeHtml(fmt(x)) + '</option>').join('');
    const curModels = selectedModels(f);
    const modelMeta = (n) => (n ? n + ' selected' : 'All');
    const modelOptsHtml = ctx.store.models.length
      ? ctx.store.models.map((m) => {
          const on = curModels.includes(m);
          return '<button type="button" class="model-opt' + (on ? ' on' : '') + '" data-model="' + escapeHtml(m) + '" data-testid="filter-model-opt" role="checkbox" aria-checked="' + on + '" aria-pressed="' + on + '"><span class="model-check" aria-hidden="true">' + icon('check', 12) + '</span><span>' + escapeHtml(rowSource(m)) + '</span></button>';
        }).join('')
      : '<span class="fp-model-empty">No models recorded</span>';
    const showMm = isListenerUser() && !!ctx.ui.showOwnerRatings;
    const quickChips = [
      ['liked', 'Liked', !!f.liked, false],
      ['rated', '4★ & up', f.minRating >= 4, false],
      ['unrated', 'Unrated', !!f.unrated, false],
      ['unplayed', 'Unplayed', !!f.unplayed, false],
      ['offline', 'Offline', !!f.offline, false],
      ...(ctx.store.hasInstrumental ? [['instrumental', 'Instrumental', !!f.instrumental, false]] : []),
      ...(showMm ? [['mm-rated', 'Blue 4★ & up', f.mmMinRating >= 4, true], ['mm-liked', 'Blue ♥', !!f.mmLiked, true]] : []),
    ];
    const quickHtml = '<div class="fp-sec"><span class="fp-sec-lbl">Quick filters</span><div class="fp-chips">' +
      quickChips.map(([id, label, on, isMm]) => '<button type="button" class="fp-chip' + (isMm ? ' mm' : '') + (on ? ' on' : '') + '" data-fp-chip="' + id + '" data-testid="filter-chip-' + id + '" aria-pressed="' + on + '">' + label + '</button>').join('') +
      '</div></div>';
    const el = popover(anchor, '<div class="filters-pop"><h4>Filters</h4>' +
      quickHtml +
      '<div class="fp-grid2">' +
      '<label>' + (showMm ? 'Your rating (yellow ★)' : 'Minimum rating') + '<select class="field" data-f="minRating" data-testid="filter-rating"><option value="0">Any</option>' + [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '"' + (n === f.minRating ? ' selected' : '') + '>' + '★'.repeat(n) + (n < 5 ? ' & up' : '') + '</option>').join('') + '</select></label>' +
      (showMm
        ? '<label class="fp-mm-lbl">MusicMan’s rating (blue ★)<select class="field" data-f="mmMinRating" data-testid="filter-mm-rating"><option value="0">Any</option>' + [1, 2, 3, 4, 5].map((n) => '<option value="' + n + '"' + (n === f.mmMinRating ? ' selected' : '') + '>' + '★'.repeat(n) + (n < 5 ? ' & up' : '') + '</option>').join('') + '</select></label>'
        : '<label>Source<select class="field" data-f="source" data-testid="filter-source">' + SOURCE_FILTERS.map((o) => '<option value="' + o.id + '"' + (o.id === (f.source || '') ? ' selected' : '') + '>' + o.label + '</option>').join('') + '</select></label>') +
      '</div>' +
      (showMm
        ? '<div class="fp-grid2"><label class="fp-mm-lbl">MusicMan’s blue heart<select class="field" data-f="mmLiked" data-testid="filter-mm-liked"><option value="0"' + (!f.mmLiked ? ' selected' : '') + '>Any</option><option value="1"' + (f.mmLiked ? ' selected' : '') + '>Blue heart only</option></select></label>' +
          '<label>Source<select class="field" data-f="source" data-testid="filter-source">' + SOURCE_FILTERS.map((o) => '<option value="' + o.id + '"' + (o.id === (f.source || '') ? ' selected' : '') + '>' + o.label + '</option>').join('') + '</select></label></div>'
        : '') +
      '<div class="fp-model-sec"><div class="fp-model-head"><span class="fp-model-lbl">Models <em class="fp-model-meta" data-testid="filter-models-count">' + modelMeta(curModels.length) + '</em></span><button type="button" class="fp-model-all" data-model-all data-testid="filter-models-all"' + (curModels.length ? '' : ' disabled') + '>All</button></div>' +
      '<div class="model-picker" data-testid="filter-model" role="group" aria-label="Models" aria-multiselectable="true">' + modelOptsHtml + '</div></div>' +
      '<label>Archive<select class="field" data-f="archive" data-testid="filter-archive">' + opt(ctx.store.archives, f.archive) + '</select></label>' +
      '<div class="fp-actions"><button class="btn ghost sm" data-testid="filters-reset">Reset all</button><button class="btn primary sm" data-testid="filters-done">Done</button></div></div>', { testid: 'filters-pop', cls: 'pad' });
    if (!el) return;
    const syncModelUi = () => {
      const sel = new Set(selectedModels(f));
      el.querySelectorAll('[data-model]').forEach((b) => {
        const on = sel.has(b.dataset.model);
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
        b.setAttribute('aria-checked', String(on));
      });
      const meta = el.querySelector('[data-testid="filter-models-count"]');
      if (meta) meta.textContent = modelMeta(sel.size);
      const allBtn = el.querySelector('[data-model-all]');
      if (allBtn) allBtn.disabled = sel.size === 0;
    };
    const syncChipsUi = () => {
      const map = {
        liked: !!f.liked,
        rated: f.minRating >= 4,
        unrated: !!f.unrated,
        unplayed: !!f.unplayed,
        offline: !!f.offline,
        instrumental: !!f.instrumental,
        'mm-rated': f.mmMinRating >= 4,
        'mm-liked': !!f.mmLiked,
      };
      el.querySelectorAll('[data-fp-chip]').forEach((b) => {
        const on = !!map[b.dataset.fpChip];
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', String(on));
      });
      const rSel = el.querySelector('[data-testid="filter-rating"]');
      if (rSel) rSel.value = String(f.minRating || 0);
      const mmRSel = el.querySelector('[data-testid="filter-mm-rating"]');
      if (mmRSel) mmRSel.value = String(f.mmMinRating || 0);
      const mmLSel = el.querySelector('[data-testid="filter-mm-liked"]');
      if (mmLSel) mmLSel.value = f.mmLiked ? '1' : '0';
    };
    el.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-fp-chip]');
      if (chip) {
        const cid = chip.dataset.fpChip;
        if (cid === 'rated') { f.minRating = f.minRating >= 4 ? 0 : 4; if (f.minRating) f.unrated = false; }
        else if (cid === 'unrated') { f.unrated = !f.unrated; if (f.unrated) f.minRating = 0; }
        else if (cid === 'mm-rated') { f.mmMinRating = f.mmMinRating >= 4 ? 0 : 4; }
        else if (cid === 'mm-liked') { f.mmLiked = !f.mmLiked; }
        else f[cid] = !f[cid];
        syncChipsUi(); renderPills(); v.update();
        return;
      }
      const optBtn = e.target.closest('[data-model]');
      if (optBtn) {
        f.models = toggleModel(selectedModels(f), optBtn.dataset.model);
        f.model = '';
        syncModelUi(); renderPills(); v.update();
        return;
      }
      if (e.target.closest('[data-model-all]')) {
        f.models = []; f.model = '';
        syncModelUi(); renderPills(); v.update();
      }
    });
    el.addEventListener('change', (e) => {
      const s = e.target.closest('[data-f]'); if (!s) return;
      f[s.dataset.f] = (s.dataset.f === 'minRating' || s.dataset.f === 'mmMinRating') ? Number(s.value) : (s.dataset.f === 'mmLiked' ? s.value === '1' : s.value);
      if (s.dataset.f === 'minRating' && f.minRating > 0) f.unrated = false;
      syncChipsUi(); renderPills(); v.update();
    });
    el.querySelector('[data-testid="filters-reset"]').onclick = () => { ui.filters = defaultFilters(); renderPills(); v.update(); closePopover(); };
    el.querySelector('[data-testid="filters-done"]').onclick = () => closePopover();
  }
  v.update();
  return { ...v, destroy: () => { ptr.destroy(); if (v.destroy) v.destroy(); }, onLibrary: () => { renderPills(); v.update(); }, onState: () => v.update(), onOffline: () => (ui.filters.offline ? v.update() : v.refreshRows()) };
}

function emptyLibraryHtml(ctx) {
  return '<div class="empty-ic">' + icon('cloud', 30) + '</div><h3>Your music is in Google Drive</h3><p>Sign in once and your library loads. Nothing to set up.</p><div class="row-btns"><button class="btn primary" data-action="signin" data-testid="empty-signin">Sign in with Google</button><button class="btn tonal" data-action="demo">Try the demo</button></div>';
}

// ---------------- Playlists ----------------
export function playlistsView(ctx, root) {
  const det = ctx.ui.playlistDetail;
  if (det) return playlistDetail(ctx, root, det);
  const render = () => keepScroll(root, () => {
    const pls = livePlaylists(ctx.store.state);
    const svCount = (id) => smartViewTracks(id, ctx.store.tracks, ctx.store.state, ctx.store.offline).length;
    root.innerHTML = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Playlists</h1><button class="btn primary sm" data-testid="new-playlist">' + icon('plus', 16) + 'New Playlist</button></div></header>' +
      '<section class="sec"><h2 class="sec-h">Smart Views</h2><div class="cards">' + SMART_VIEWS.map((s, i) => '<button class="card smart" data-smart="' + s.id + '" data-testid="smart-' + s.id + '" style="--c' + '">' + '<span class="card-ic sv' + i + '">' + icon(s.icon, 22) + '</span><span class="card-t">' + s.name + '</span><span class="card-s">' + (svCount(s.id) === 1 ? '1 song' : svCount(s.id) + ' songs') + ' · ' + s.desc + '</span></button>').join('') + '</div></section>' +
      '<section class="sec"><h2 class="sec-h">Your Playlists</h2>' + (pls.length ? '<div class="pl-list">' + pls.map((p) => {
        const first = ctx.store.byId.get(p.trackIds[0]);
        return '<div class="pl-row" data-pl="' + escapeHtml(p.id) + '" data-testid="playlist-row"><button class="pl-open" data-open="' + escapeHtml(p.id) + '">' + (first ? artHtml(first, 'md') : '<div class="art md" style="' + artStyle({ fileId: p.id }) + '">' + icon('playlist', 22) + '</div>') + '<span class="pl-meta"><span class="pl-name" dir="auto">' + escapeHtml(p.name) + '</span><span class="pl-sub">' + p.trackIds.length + ' songs</span></span></button><button class="ic" data-plplay="' + escapeHtml(p.id) + '" aria-label="Play playlist">' + icon('play', 18) + '</button><button class="ic" data-plmore="' + escapeHtml(p.id) + '" aria-label="Playlist options" data-testid="playlist-more">' + icon('more', 19) + '</button></div>';
      }).join('') + '</div>' : '<div class="empty small"><p>No playlists yet. Create one, or add songs from any song’s ⋯ menu.</p></div>') + '</section></div>';
  });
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
  const L = listeningMetrics({ tracks, state });
  let listen = 0, rated = 0, ratingSum = 0, liked = 0;
  const hist = [0, 0, 0, 0, 0];
  const byStyle = new Map();
  for (const { t, s } of L.per) {
    listen += s.listenSec;
    if (s.rating) { rated++; ratingSum += s.rating; hist[s.rating - 1]++; }
    if (s.liked) liked++;
    for (const k of styleKeywords(t.style)) { const o = byStyle.get(k) || { songs: 0, plays: 0 }; o.songs++; o.plays += s.plays; byStyle.set(k, o); }
  }
  const styles = [...byStyle.entries()].sort((a, b) => b[1].songs - a[1].songs || b[1].plays - a[1].plays).slice(0, 8);
  return { ...L, listen, rated, avg: rated ? ratingSum / rated : 0, liked, offline: offline.size, total: tracks.length, hist, top: L.played.slice(0, 10), byStyle: styles };
}

export function metricsCsv(ctx) {
  const m = computeMetrics(ctx);
  const esc = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['Title', 'Song ID', 'Archive', 'Model', 'Rating', 'Liked', 'Plays', 'Skips', 'Listen Minutes', 'Last Played', 'Offline']];
  for (const { t, s } of m.per) rows.push([t.title, t.songId, t.archive, shortModel(t.model), s.rating || '', s.liked ? 'Yes' : 'No', s.plays, s.skips, (s.listenSec / 60).toFixed(1), s.lastPlayed ? new Date(s.lastPlayed).toISOString() : '', ctx.store.offline.has(t.fileId) ? 'Yes' : 'No']);
  return '\uFEFF' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}

function metricRowHtml(key, it, i) { return '<li><button class="m-row" data-list="' + key + '" data-i="' + i + '" data-testid="m-row"><span class="top-n">' + (i + 1) + '</span>' + artHtml(it.t, 'xs') + '<span class="top-t" dir="auto">' + escapeHtml(it.t.title) + '</span>' + (it.v ? '<span class="top-v">' + escapeHtml(it.v) + '</span>' : '') + '</button></li>'; }
const li = metricRowHtml;
const fmtMin = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };

export function metricsView(ctx, root) {
  let lists = {};
  const render = () => keepScroll(root, () => {
    const m = computeMetrics(ctx);
    const maxH = Math.max(1, ...m.hist);
    const bars = (list) => { const mx = Math.max(1, ...list.map(([, o]) => o.songs)); return list.map(([k, o]) => '<div class="bk"><span class="bk-l" dir="auto">' + escapeHtml(k) + '</span><span class="bk-bar"><i style="width:' + (o.songs / mx * 100).toFixed(1) + '%"></i></span><span class="bk-v">' + o.songs + '<small> · ' + o.plays + ' plays</small></span></div>').join('') || '<p class="muted">No data yet.</p>'; };
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    lists = {
      rising: { title: 'Rising this week', items: m.rising.map((x) => ({ t: x.t, v: plural(x.n, 'play') })), empty: 'Songs you play a lot this week show up here.' },
      played: { title: 'Most played', items: m.played.map((x) => ({ t: x.t, v: String(x.s.plays) })), empty: 'Play some songs to see your top list.' },
      skipped: { title: 'Most skipped', items: m.skipped.map((x) => ({ t: x.t, v: plural(x.s.skips, 'skip') + ' · ' + Math.round(x.rate * 100) + '%' })), empty: 'No skips yet.' },
      never: { title: 'Never played', items: m.neverPlayed.map((x) => ({ t: x.t, v: '' })), empty: 'You have played every song.' },
      toprated: { title: 'Top rated (4–5★)', items: m.topRated.map((x) => ({ t: x.t, v: x.s.rating + '★' })), empty: 'Rate songs 4 or 5 stars to collect them here.' },
      unrated: { title: 'Not rated yet', items: m.unrated.map((x) => ({ t: x.t, v: '' })), empty: 'Every song has a rating.' },
      recent: { title: 'Recently played', items: m.recent.map((x) => ({ t: x.t, v: timeAgo(x.at) })), empty: 'Nothing yet.' },
    };
    const panel = (key, { limit = 5, testid = '', head = '', extra = '' } = {}) => {
      const L = lists[key];
      return '<section class="panel" data-testid="m-' + key + '"><div class="sec-row"><h2 class="sec-h">' + L.title + '</h2>' + (L.items.length > limit ? '<button class="see-all" data-all="' + key + '" data-testid="all-' + key + '">See all ' + L.items.length + '</button>' : '') + '</div>' + head +
        (L.items.length ? '<ol class="top"' + (testid ? ' data-testid="' + testid + '"' : '') + '>' + L.items.slice(0, limit).map((it, i) => li(key, it, i)).join('') + '</ol>' : '<p class="muted">' + L.empty + '</p>') + extra + '</section>';
    };
    const mx = Math.max(1, ...m.days.map((d) => d.sec));
    const delta = m.week.delta == null ? (m.week.sec ? 'first week of data' : 'nothing yet') : (m.week.delta >= 0 ? '↑ ' : '↓ ') + Math.round(Math.abs(m.week.delta) * 100) + '% vs last week';
    const time = '<section class="panel time" data-testid="m-time"><h2 class="sec-h">Listening time</h2><div class="time-row">' +
      '<div><div class="big" data-testid="week-time">' + fmtMin(m.week.sec) + '</div><div class="muted small">This week · <span data-testid="week-delta">' + delta + '</span></div></div>' +
      '<div><div class="big" data-testid="month-time">' + fmtMin(m.month.sec) + '</div><div class="muted small">' + (m.month.truncated ? 'Since ' + new Date(m.month.since).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'Last 30 days') + ' · ' + plural(m.month.plays, 'play') + '</div></div></div>' +
      '<div class="spark" role="img" aria-label="Minutes listened each day for the last 14 days" data-testid="spark">' + m.days.map((d, i) => '<i class="' + (d.sec ? '' : 'z') + (i === 13 ? ' today' : '') + '" style="height:' + (d.sec ? Math.max(8, d.sec / mx * 100).toFixed(0) : 6) + '%" title="' + fmtMin(d.sec) + '"></i>').join('') + '</div>' +
      '<div class="spark-l muted"><span>14 days ago</span><span>Today</span></div></section>';
    const never = lists.never.items.length;
    const neverHead = never ? '<div class="never"><span><b data-testid="never-count">' + never + '</b> of ' + m.total + ' songs still unplayed</span><button class="btn primary sm" data-play-never data-testid="play-never">' + icon('shuffle', 16) + 'Shuffle them</button></div>' : '';
    const skipHead = m.skipped.length ? '<p class="muted small" data-testid="skip-rate">Overall you skip ' + Math.round(m.skipRate * 100) + '% of what you start.</p>' : '';
    const ratings = '<section class="panel" data-testid="m-ratings"><h2 class="sec-h">Ratings</h2><div class="hist" data-testid="rating-hist">' + [5, 4, 3, 2, 1].map((n) => '<div class="h-row"><span class="h-l">' + n + '★</span><span class="h-bar"><i style="width:' + (m.hist[n - 1] / maxH * 100).toFixed(1) + '%"></i></span><span class="h-v">' + m.hist[n - 1] + '</span></div>').join('') + '</div>' +
      '<div class="chips"><button class="chip" data-all="toprated" data-testid="chip-toprated">Top rated <b>' + m.topRated.length + '</b></button><button class="chip" data-all="unrated" data-testid="chip-unrated">Not rated <b>' + m.unrated.length + '</b></button></div></section>';
    root.innerHTML = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Metrics</h1><button class="btn tonal sm" data-testid="export-csv">' + icon('download', 16) + 'Export CSV</button></div></header>' +
      '<div class="stat-grid">' +
      stat('Total plays', m.plays, 'total-plays') + stat('Listening time', formatLongDuration(m.listen), 'listen-time') + stat('Rated', m.rated + '<small> · avg ' + (m.avg ? m.avg.toFixed(1) : '–') + '★</small>', 'rated') + stat('Liked', m.liked, 'liked') + stat('Offline', m.offline + '<small> / ' + m.total + '</small>', 'offline') + '</div>' +
      time +
      '<div class="m-grid">' +
      panel('rising') + panel('played', { testid: 'top-list' }) + panel('skipped', { head: skipHead }) + panel('never', { head: neverHead, limit: 4 }) + ratings + panel('recent', { testid: 'recent-list', limit: 6 }) +
      '<section class="panel"><h2 class="sec-h">Top Styles</h2>' + bars(m.byStyle) + '</section>' +
      '</div></div>';
  });
  render();
  const playFrom = (key, i, shuffle = false) => { const ids = lists[key].items.map((x) => x.t.fileId); if (ids.length) ctx.engine.playList(ids, i, { shuffle }); };
  root.onclick = (e) => {
    if (e.target.closest('[data-testid="export-csv"]')) { downloadBlob('listening-metrics-' + new Date().toISOString().slice(0, 10) + '.csv', new Blob([metricsCsv(ctx)], { type: 'text/csv;charset=utf-8' })); toast('Metrics CSV exported'); return; }
    if (e.target.closest('[data-play-never]')) { playFrom('never', 0, true); toast('Shuffling unplayed songs'); return; }
    const row = e.target.closest('.m-row'); if (row) { playFrom(row.dataset.list, Number(row.dataset.i)); return; }
    const all = e.target.closest('[data-all]');
    if (all) {
      const key = all.dataset.all; const L = lists[key]; if (!L) return;
      const shown = L.items.slice(0, 500);
      modal({ title: L.title + ' · ' + L.items.length, wide: true, testid: 'metric-list', body: '<ol class="top m-all">' + shown.map((it, i) => li(key, it, i)).join('') + '</ol>', onMount: (wrap, close) => {
        wrap.querySelector('.modal-body').addEventListener('click', (ev) => { const r = ev.target.closest('.m-row'); if (r) { playFrom(r.dataset.list, Number(r.dataset.i)); close(null); } });
      } });
    }
  };
  return { onState: render, onLibrary: render, onOffline: render };
}
function editsPanel(ctx) {
  const n = ctx.edits.pending(); const st = ctx.edits.status;
  const label = n ? n + ' song edit' + (n === 1 ? '' : 's') + ' waiting to save to Drive' : st.state === 'error' ? st.message : 'All song edits are saved in Drive';
  const btn = !n ? '' : st.state === 'needs-access' ? '<button class="btn primary sm" data-o="edits-allow" data-testid="edits-allow">Allow editing</button>' : st.state === 'signed-out' ? '<button class="btn primary sm" data-o="edits-signin">Sign in</button>' : st.state === 'saving' ? '' : '<button class="btn tonal sm" data-o="edits-retry" data-testid="edits-retry">Try again</button>';
  return '<section class="panel"><h2 class="sec-h">' + icon('edit', 18) + 'Song edits</h2><p data-testid="edits-status"><b>' + escapeHtml(label) + '</b><br><span class="muted small">' + escapeHtml(n && st.message ? st.message : 'Edits you make in Song Info are saved into the song files in your Drive.') + '</span></p><div class="row-btns">' + btn + '</div></section>';
}
function musicManagerPanel() {
  const rec = getMusicManagerHookRecord();
  const live = getMusicManagerHook();
  const name = activeMusicManagerAccountName(rec);
  const status = live
    ? '<span class="dot ok"></span>Live bot account: ' + escapeHtml(name)
    : '<span class="dot warn"></span>Webhook key not set yet (' + escapeHtml(name) + ')';
  return '<section class="panel" data-testid="mm-ai-panel"><h2 class="sec-h">' + icon('upmaster', 18) + 'MusicManager AI</h2><p class="conn" data-testid="mm-ai-status">' + status + '</p><p class="muted small">Tap the sparkle icon next to any song’s heart to send it to MusicManager for AI reverb cleaning and Suno v6.1 Wild remastering.</p><div class="row-btns"><button class="btn tonal sm" data-o="mm-settings" data-testid="mm-open-settings">' + icon('settings', 16) + 'MusicManager webhook settings</button></div></section>';
}
function thumbsPanel(ctx) {
  const th = ctx.thumbs; if (!th || !th.supported()) return '';
  const s = th.snapshot(); const ad = ctx.adapter;
  let label;
  if (s.state === 'running') label = 'Drive thumbnails ' + s.done + '/' + s.total;
  else if (s.state === 'done') label = 'Drive thumbnails Done ' + s.done + '/' + s.total + ' set';
  else if (s.state === 'needs-access') label = 'Drive thumbnails need editing permission';
  else if (s.state === 'signed-out') label = 'Sign in to set Drive thumbnails';
  else if (s.state === 'offline') label = 'Drive thumbnails paused (offline)';
  else if (s.state === 'error') label = 'Drive thumbnails ' + s.done + '/' + s.total + (s.failed ? ', ' + s.failed + ' failed' : '');
  else label = ad.hasValidToken() && th.allowed() ? 'Drive thumbnails start on their own' : 'Drive thumbnails are not set yet';
  const counts = s.state === 'done' && (s.skipped || s.failed) ? [s.skipped ? s.skipped + ' skipped (no usable cover)' : '', s.failed ? s.failed + ' failed' : ''].filter(Boolean).join(', ') + '. ' : '';
  const note = counts + (s.message && !counts ? s.message : s.failed && s.state === 'done' ? 'Tap Set Drive thumbnails now to retry the failed ones.' : 'Puts each song cover on its file in Google Drive, so Drive shows it too. Only the file details change, never the song.');
  const busy = s.state === 'running';
  return '<section class="panel"><h2 class="sec-h">' + icon('sparkle', 18) + 'Drive thumbnails</h2><p data-testid="thumbs-status"><b>' + escapeHtml(label) + '</b><br><span class="muted small">' + escapeHtml(note) + '</span></p>' +
    '<div class="progress' + (busy ? ' live' : '') + '" data-testid="thumbs-progress"><i style="width:' + (s.total ? Math.round(Math.min(s.total, s.done + s.skipped + s.failed) / s.total * 100) : 0) + '%"></i></div>' +
    '<div class="row-btns"><button class="btn tonal sm" data-o="thumbs-now" data-testid="thumbs-now"' + (busy ? ' disabled' : '') + '>Set Drive thumbnails now</button></div></section>';
}
function stat(label, value, id) { return '<div class="stat" data-testid="stat-' + id + '"><span class="stat-l">' + label + '</span><span class="stat-v">' + value + '</span></div>'; }

// ---------------- Settings (was Offline & Sync) ----------------
export function offlineView(ctx, root) {
  const suno = { kind: null, status: null, pending: '', awaitingAck: false, pendingId: '', pendingAction: '', pendingAt: '', logsSentAtBefore: '', logsStatusBefore: '', message: '', logOpen: false, failedOpen: false };
  const proxyUi = { manualOpen: false, tokenValue: '' };
  const folderUi = { open: false, loading: false, files: null, error: '' };
  let alive = true;
  let ackTimer = 0;
  const paintSuno = () => {
    const panel = root.querySelector('[data-testid="suno-exporter"]');
    if (panel) panel.innerHTML = renderExporterPanel(suno);
  };
  const finishSunoCommand = (message) => {
    suno.awaitingAck = false;
    suno.pending = '';
    suno.pendingId = '';
    suno.pendingAction = '';
    suno.pendingAt = '';
    suno.message = message;
    poller.setIntervalMs(POLL_MS);
    if (ackTimer) { clearTimeout(ackTimer); ackTimer = 0; }
  };
  const applyHeartbeat = (result) => {
    if (!alive) return;
    suno.kind = result.kind;
    suno.status = result.status || null;
    if (result.kind === 'error') suno.error = result.error;
    if (suno.awaitingAck && result.status) {
      const ack = result.status.lastCommandAck;
      const ackMatch = !!(suno.pendingId && ack && ack.id === suno.pendingId);
      const logsMatch = suno.pendingAction === 'send_logs' && sendLogsConfirmed(result.status, {
        pendingId: suno.pendingId,
        pendingAt: suno.pendingAt,
        previousSentAt: suno.logsSentAtBefore,
        previousStatus: suno.logsStatusBefore,
      });
      if (ackMatch || logsMatch) {
        const action = suno.pendingAction || (ack && ack.action) || '';
        finishSunoCommand(action === 'send_logs'
          ? commandResultMessage(ackMatch ? ack : { action: 'send_logs', status: 'ok' }, result.status)
          : ((ack && ack.message) || 'Done'));
      }
    }
    paintSuno();
  };
  const poller = createExporterPoller({
    intervalMs: POLL_MS,
    read: () => readExporterHeartbeat(ctx.adapter),
    onResult: applyHeartbeat,
  });
  const syncPolling = () => {
    if (!alive) return;
    if (document.visibilityState === 'hidden') poller.stop();
    else poller.start();
  };
  const onVis = () => syncPolling();
  document.addEventListener('visibilitychange', onVis);
  const render = async () => {
    const sync = ctx.sync.status; const ad = ctx.adapter;
    const prog = ctx.downloads.progress();
    const [est, lru, persisted, pinnedBytes, savedFolder] = await Promise.all([idb.storageEstimate(), idb.lruInfo(), idb.isPersisted(), idb.pinnedSize(), getSavedFolder()]);
    if (!alive) return;
    const pct = est.quota ? Math.min(100, (est.usage / est.quota) * 100) : 0;
    const conn = ad.kind === 'mock' ? '<span class="dot ok"></span>Demo library (no Google account)' : !ad.isConfigured() ? '<span class="dot"></span>Not set up' : ad.hasValidToken() ? '<span class="dot ok"></span>Connected to Google Drive' : '<span class="dot warn"></span>Signed out — your library still works offline';
    const proxyOn = ad.kind !== 'mock' && ad.canRefreshSilently && ad.canRefreshSilently();
    const proxyPanel = ad.kind === 'mock' ? '' : renderProxySignInPanel({ linked: proxyOn, manualOpen: proxyUi.manualOpen, tokenValue: proxyUi.tokenValue });
    const syncLabel = { idle: 'Not synced yet', ok: 'Up to date', syncing: sync.message || 'Syncing…', error: 'Could not sync: ' + sync.message, auth: 'Reconnect to sync', offline: 'Offline — will sync later' }[sync.state] || '';
    const dlPct = prog.total ? (prog.fraction != null ? prog.fraction : ((prog.done + prog.failed) / prog.total)) * 100 : 0;
    const dlBytes = prog.running && (prog.bytesReceived || prog.bytesTotal) ? ' · ' + fmtBytes(prog.bytesReceived || 0) + (prog.bytesTotal ? ' / ' + fmtBytes(prog.bytesTotal) : '') : '';
    const canPickFolder = supportsFolderPicker();
    const folderLabel = folderDisplayLabel(savedFolder);
    const folderListHtml = folderUi.open ? (
      folderUi.loading ? '<p class="muted small">Reading folder…</p>' :
      folderUi.error ? '<p class="muted small">' + escapeHtml(folderUi.error) + '</p>' :
      folderUi.files && folderUi.files.length ? '<div class="muted small" data-testid="dl-folder-files" style="max-height:180px;overflow:auto;margin-top:8px;border-top:1px solid var(--line);padding-top:8px">' +
        folderUi.files.map((f) => '<div style="display:flex;justify-content:space-between;gap:8px;padding:3px 0"><span dir="auto" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(f.name) + '</span><span style="flex-shrink:0">' + fmtBytes(f.size) + '</span></div>').join('') +
        '</div>' : '<p class="muted small" data-testid="dl-folder-empty">No files saved in this folder yet.</p>'
    ) : '';
    const downloadFolderPanel = '<section class="panel span2" data-testid="dl-folder-panel"><h2 class="sec-h">' + icon('folder', 18) + 'Download Folder</h2>' + (
      canPickFolder
        ? '<p class="conn" data-testid="dl-folder-status">' + (folderLabel ? '<span class="dot ok"></span>Saving MP3s to <b>' + escapeHtml(folderLabel) + '</b>' : '<span class="dot"></span>Browser default Downloads (choose Downloads to auto-save into <b>Downloads / MusicMan</b>)') + '</p>' +
          '<p class="muted small">Pick your Downloads folder (or any folder) and MusicMan will automatically create and save MP3s inside a <b>MusicMan</b> subfolder.</p>' +
          '<div class="row-btns"><button class="btn primary sm" data-o="folder-pick" data-testid="folder-pick">' + icon('folder', 16) + (folderLabel ? 'Change Folder…' : 'Choose Folder…') + '</button>' +
          (folderLabel ? '<button class="btn tonal sm" data-o="folder-browse" data-testid="folder-browse">' + (folderUi.open ? 'Refresh Files' : 'Explore Folder') + '</button><button class="btn ghost sm" data-o="folder-reset" data-testid="folder-reset">Reset</button>' : '') + '</div>' +
          folderListHtml
        : '<p class="conn" data-testid="dl-folder-status"><span class="dot"></span>Managed by Safari Downloads</p>' +
          '<p class="muted small">On iPhone and iPad, Safari does not let web apps pick subfolders directly. To save every MP3 into a <b>MusicMan</b> folder, open <b>iOS Settings → Apps → Safari → Downloads → Other…</b> and pick or create a <b>MusicMan</b> folder in Files once.</p>'
    ) + '</section>';
    const adminMode = !ctx.session || isAdminSession(ctx.session);
    const accountPanel = ctx.session && ctx.session.provider !== 'drive-legacy' ? ('<section class="panel" data-testid="account-panel"><h2 class="sec-h">' + icon('user', 18) + 'Account</h2><div class="account-head"><b>' + escapeHtml(ctx.session.displayName || ctx.session.email || 'Signed in') + '</b>' + (isAdminSession(ctx.session) ? '<span class="role-pill admin" data-testid="admin-role-pill">' + icon('shield', 12) + ' Admin</span>' : '') + '</div>' + (ctx.session.email ? '<p class="muted small account-email">' + escapeHtml(ctx.session.email) + '</p>' : '') + '<div class="row-btns"><button class="btn ghost sm" data-o="auth-signout" data-testid="settings-signout">Sign out</button></div></section>') : '';
    const html = '<div class="scroller"><header class="vhead"><div class="title-row"><h1>Settings</h1></div></header><div class="o-grid">' +
      accountPanel +
      (!adminMode ? '<section class="panel" data-testid="ratings-prefs-panel"><h2 class="sec-h">' + icon('star', 18) + 'Ratings</h2><label class="admin-toggle"><input type="checkbox" data-o="split-mm-ratings" data-testid="toggle-split-mm-ratings"' + (ctx.ui.splitOwnerRatings ? ' checked' : '') + '><div><b>Split MusicMan’s ratings from mine</b><div class="muted small">Off (default): Highest Rated sorts your stars and MusicMan’s blue stars together. Turn on to sort by MusicMan’s ratings separately.</div></div></label></section>' : '') +
      (adminMode ? '<section class="panel"><h2 class="sec-h">' + icon('cloud', 18) + 'Google Drive</h2><p class="conn" data-testid="conn-status">' + conn + '</p><div class="row-btns">' +
        (ad.kind !== 'mock' && ad.isConfigured() && !ad.hasValidToken() ? '<button class="btn primary sm" data-o="connect" data-testid="connect">Connect Google Drive</button>' : '') +
        (ad.kind !== 'mock' && ad.hasValidToken() ? '<button class="btn ghost sm" data-o="disconnect">Sign out</button>' : '') +
        '<button class="btn tonal sm" data-o="setup" data-testid="open-setup">' + icon('settings', 16) + 'Setup</button></div></section>' : '') +
      (adminMode ? proxyPanel : '') +
      (adminMode ? editsPanel(ctx) : '') +
      (adminMode ? thumbsPanel(ctx) : '') +
      '<section class="panel"><h2 class="sec-h">' + icon('sync', 18) + 'Sync</h2><p data-testid="sync-status"><b>' + escapeHtml(syncLabel) + '</b><br><span class="muted">Last synced ' + timeAgo(sync.lastSyncAt) + ' · your ratings, plays and playlists stay in sync across your devices.</span></p><div class="row-btns"><button class="btn primary sm" data-o="sync" data-testid="sync-now">Sync Now</button>' + (adminMode ? '<button class="btn tonal sm" data-o="newfiles" data-testid="sync-new">Sync New Files</button>' : '') + '</div></section>' +
      (adminMode ? musicManagerPanel() : '') +
      (adminMode ? '<section class="panel span2" data-testid="suno-exporter">' + renderExporterPanel(suno) + '</section>' : '') +
      '<section class="panel span2"><h2 class="sec-h">' + icon('download', 18) + 'Downloads</h2><p class="muted"><b data-testid="offline-count">' + ctx.store.offline.size + '</b> of ' + ctx.store.tracks.length + ' songs saved on this device (' + fmtBytes(pinnedBytes) + ').</p>' +
        '<div class="progress' + (prog.running ? ' live' : '') + '" data-testid="dl-progress"><i style="width:' + dlPct.toFixed(1) + '%"></i></div><p class="muted small" data-testid="dl-status">' + (prog.running ? 'Downloading ' + (prog.done + prog.failed) + ' of ' + prog.total + dlBytes + '…' : prog.total ? 'Finished: ' + prog.done + ' saved' + (prog.failed ? ', ' + prog.failed + ' failed' : '') : 'Idle') + (prog.error ? ' — ' + escapeHtml(prog.error) : '') + '</p>' +
        '<div class="row-btns"><button class="btn primary sm" data-o="dl-all" data-testid="dl-all">Download All</button><button class="btn tonal sm" data-o="dl-filtered" data-testid="dl-filtered">Download Library View (' + ctx.actions.currentFilteredIds().length + ')</button><button class="btn tonal sm" data-o="dl-top" data-testid="dl-top">Download Top Rated</button>' + (prog.running ? '<button class="btn ghost sm" data-o="dl-cancel" data-testid="dl-cancel">Cancel</button>' : '') + '<button class="btn danger-ghost sm" data-o="dl-clear" data-testid="dl-clear">Remove All Downloads</button></div>' +
        '<p class="muted small" data-testid="dl-filtered-note">Library View uses the search and filters set on the Library tab: <b>' + escapeHtml(ctx.actions.filterSummary()) + '</b></p></section>' +
      downloadFolderPanel +
      '<section class="panel"><h2 class="sec-h">Storage</h2><div class="meter" data-testid="storage-meter"><i style="width:' + pct.toFixed(1) + '%"></i></div><p class="muted small">' + fmtBytes(est.usage) + ' used of ' + fmtBytes(est.quota) + ' available to this app' + (persisted ? ' · protected from cleanup' : '') + '</p>' + (persisted ? '' : '<div class="row-btns"><button class="btn tonal sm" data-o="persist">Keep downloads safe</button></div>') + '</section>' +
      '<section class="panel"><h2 class="sec-h">Auto-cache</h2><p class="muted small" data-testid="lru-info">Up to ' + idb.LRU_MAX + ' songs you streamed (about ' + fmtBytes(idb.LRU_MAX_BYTES) + ') stay cached for instant replay, and the next songs in your queue are kept. Now: ' + lru.count + ' songs, ' + fmtBytes(lru.size) + '.</p><div class="row-btns"><button class="btn tonal sm" data-o="lru-clear" data-testid="lru-clear">Clear cache</button></div></section>' +
      '<section class="panel"><h2 class="sec-h">' + icon('sparkle', 18) + 'About</h2><p class="muted small" data-testid="about-version">MusicMan <b>v' + APP_VERSION + '</b>' + (releaseLabel() ? ' · Released ' + escapeHtml(releaseLabel()) : '') + '</p><div class="row-btns"><button class="btn tonal sm" data-o="whatsnew" data-testid="about-whatsnew">What\'s new</button><button class="btn tonal sm" data-o="checkupdate" data-testid="about-check">Check for updates</button></div></section>' +
      '<section class="panel span2"><h2 class="sec-h">Backup</h2><p class="muted small">Save a copy of your ratings, play counts, notes and playlists, or restore from a backup. Importing adds to what you already have and never wipes it.</p><div class="row-btns"><button class="btn tonal sm" data-o="export" data-testid="export-state">' + icon('download', 16) + 'Export backup</button><label class="btn tonal sm file-btn">' + icon('upload', 16) + 'Import backup<input type="file" accept="application/json,.json" data-testid="import-state" hidden></label></div></section>' +
      '</div></div>';
    keepScroll(root, () => { root.innerHTML = html; });
    const tokenInp = root.querySelector('[data-testid="proxy-token"]');
    if (tokenInp && proxyUi.tokenValue) tokenInp.value = proxyUi.tokenValue;
  };
  render();
  if (!ctx.session || isAdminSession(ctx.session)) syncPolling();
  const refreshSuno = async () => {
    try { applyHeartbeat(await readExporterHeartbeat(ctx.adapter)); }
    catch (err) { applyHeartbeat({ kind: 'error', error: err }); }
  };
  const runSunoAction = async (action) => {
    if (suno.pending || suno.awaitingAck) return;
    suno.pending = action; suno.awaitingAck = false; suno.pendingAction = action; suno.message = action === 'send_logs' ? SEND_LOGS_PENDING : '';
    suno.logsSentAtBefore = (suno.status && suno.status.lastLogsSentAt) || '';
    suno.logsStatusBefore = (suno.status && suno.status.lastLogsStatus) || '';
    paintSuno();
    try {
      const cmd = await writeExporterCommand(ctx.adapter, action);
      if (!alive) return;
      suno.pendingId = cmd.id;
      suno.pendingAt = cmd.requestedAt;
      suno.pending = 'wait';
      suno.awaitingAck = true;
      suno.message = action === 'send_logs' ? SEND_LOGS_PENDING : pendingLabel('wait', suno.status && suno.status.host);
      paintSuno();
      poller.setIntervalMs(ACK_POLL_MS);
      poller.poll();
      ackTimer = setTimeout(() => {
        if (!alive || !suno.awaitingAck) return;
        const host = (suno.status && suno.status.host) || 'The Surface';
        const timedOutLogs = suno.pendingAction === 'send_logs';
        suno.awaitingAck = false; suno.pending = ''; suno.pendingId = ''; suno.pendingAction = ''; suno.pendingAt = '';
        suno.message = timedOutLogs ? host + ' has not sent the logs yet' : host + ' has not responded yet';
        poller.setIntervalMs(POLL_MS);
        paintSuno();
      }, ACK_WAIT_MS);
    } catch (err) {
      if (!alive) return;
      suno.pending = ''; suno.awaitingAck = false; suno.pendingId = ''; suno.pendingAction = ''; suno.pendingAt = '';
      suno.message = (err && err.message) || 'Could not send that request to the Surface';
      toast(suno.message, { kind: 'err' });
      paintSuno();
    }
  };
  root.onclick = async (e) => {
    if (!e.target.closest('.sx-menu')) {
      root.querySelectorAll('.sx-menu[open]').forEach((m) => m.removeAttribute('open'));
    }
    const sunoBtn = e.target.closest('[data-suno]');
    if (sunoBtn) {
      const openMenu = sunoBtn.closest('.sx-menu');
      if (openMenu) openMenu.removeAttribute('open');
      const act = sunoBtn.dataset.suno;
      if (act === 'refresh') { suno.message = ''; paintSuno(); refreshSuno(); return; }
      await runSunoAction(act);
      return;
    }
    const b = e.target.closest('[data-o]'); if (!b) return;
    if (b.dataset.o === 'auth-signout' && ctx.actions.signOut) { ctx.actions.signOut(); return; }
    const a = b.dataset.o; const A = ctx.actions;
    if (a === 'connect') A.connect();
    else if (a === 'mm-settings') { await A.openMusicManagerSettings(); render(); }
    else if (a === 'proxy-save') { const inp = root.querySelector('[data-testid="proxy-token"]'); proxyUi.tokenValue = inp ? inp.value : ''; await A.linkProxySession(inp && inp.value); proxyUi.tokenValue = ''; proxyUi.manualOpen = false; render(); }
    else if (a === 'proxy-disconnect') { await A.disconnectProxy(); proxyUi.manualOpen = false; proxyUi.tokenValue = ''; render(); }
    else if (a === 'edits-allow') A.allowEditing();
    else if (a === 'edits-signin') A.connect();
    else if (a === 'edits-retry') ctx.edits.process();
    else if (a === 'thumbs-now') A.setDriveThumbnails();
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
    else if (a === 'whatsnew') ctx.updates && ctx.updates.openWhatsNew();
    else if (a === 'checkupdate') { const r = ctx.updates && await ctx.updates.check({ force: true }); toast(!r ? 'Couldn’t check right now' : r.kind === 'available' ? 'Version ' + r.info.version + ' is ready' : 'You’re on the latest version'); }
    else if (a === 'folder-pick') {
      try {
        const res = await pickDownloadFolder();
        folderUi.open = true; folderUi.loading = true; folderUi.error = ''; render();
        const listing = await listFolderFiles();
        folderUi.loading = false; folderUi.files = listing.files;
        toast('Downloads will save to ' + res.label);
        render();
      } catch (err) {
        if (!err || err.name !== 'AbortError') toast((err && err.message) || 'Could not choose folder', { kind: 'err' });
      }
    }
    else if (a === 'folder-browse') {
      folderUi.open = true; folderUi.loading = true; folderUi.error = ''; render();
      try {
        const listing = await listFolderFiles();
        folderUi.loading = false;
        if (listing.permissionDenied) { folderUi.error = 'Folder permission needed — tap Change Folder to grant access.'; folderUi.files = []; }
        else { folderUi.files = listing.files; }
      } catch (err) {
        folderUi.loading = false; folderUi.error = (err && err.message) || 'Could not read folder';
      }
      render();
    }
    else if (a === 'folder-reset') {
      await clearDownloadFolder();
      folderUi.open = false; folderUi.files = null; folderUi.error = '';
      toast('Reset to browser default Downloads');
      render();
    }
    else if (a === 'export') A.exportState();
  };
  root.onchange = (e) => {
    const chk = e.target.closest('[data-o="split-mm-ratings"]');
    if (chk) {
      ctx.ui.splitOwnerRatings = !!chk.checked;
      if (!ctx.ui.splitOwnerRatings && ctx.ui.library.sort === 'mmRating') ctx.ui.library.sort = 'rating';
      try {
        const uidKey = (ctx.session && ctx.session.uid) || 'anon';
        localStorage.setItem('dmp:splitOwnerRatings:' + uidKey, ctx.ui.splitOwnerRatings ? '1' : '0');
      } catch {}
      toast(ctx.ui.splitOwnerRatings ? 'Ratings split — MusicMan’s Rating added to Sort' : 'Ratings combined under Highest Rated');
      return;
    }
    const i = e.target.closest('[data-testid="import-state"]');
    if (i && i.files[0]) { ctx.actions.importState(i.files[0]).then(render); i.value = ''; }
  };
  root.addEventListener('toggle', (e) => {
    const d = e.target; if (!d || d.tagName !== 'DETAILS') return;
    if (d.dataset.testid === 'suno-log') suno.logOpen = d.open;
    if (d.dataset.testid === 'suno-failed') suno.failedOpen = d.open;
    if (d.dataset.testid === 'proxy-manual') proxyUi.manualOpen = d.open;
  }, true);
  root.addEventListener('input', (e) => {
    const inp = e.target.closest('[data-testid="proxy-token"]');
    if (inp) proxyUi.tokenValue = inp.value;
  });
  return {
    onState: () => {}, onLibrary: render, onOffline: render, onSync: render, onDownloads: render,
    destroy: () => { alive = false; poller.stop(); if (ackTimer) clearTimeout(ackTimer); document.removeEventListener('visibilitychange', onVis); },
  };
}
