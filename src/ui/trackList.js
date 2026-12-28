import { canUseUpmaster, canEditLibrary, isAdminSession } from '../auth/roles.js';
import { icon } from './icons.js';
import { getUpmasterJobs, upmasterVisualState } from '../upmaster/status.js';
import { artHtml, starsHtml } from './components.js';
import { makeDoubleTap } from './doubleTap.js';
import { escapeHtml, rowSource } from '../utils/normalize.js';
import { isJustAdded, extraIdSet, trackAddedAt, formatUploadedAgo } from '../library/justAdded.js';

export const ROW_H = 64;
export const ROW_H_NARROW = 80;
export function currentRowH() {
  return typeof window !== 'undefined' && window.innerWidth <= 640 ? ROW_H_NARROW : ROW_H;
}

// Windowed list: only the visible rows (+overscan) are in the DOM, so 700+ rows stay 60fps.
export class VirtualList {
  constructor({ scroller, host, rowHeight = currentRowH(), renderRow, overscan = 8 }) {
    Object.assign(this, { scroller, host, rowHeight, renderRow, overscan });
    this.items = []; this.range = [-1, -1];
    host.classList.add('vlist');
    this.inner = document.createElement('div'); this.inner.className = 'vinner';
    host.appendChild(this.inner);
    this.onScroll = () => { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.render(); }); };
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.ro = new ResizeObserver(() => this.render(true)); this.ro.observe(scroller);
  }
  syncRowHeight() {
    const next = currentRowH();
    if (next !== this.rowHeight) { this.rowHeight = next; this.range = [-1, -1]; }
    this.host.style.height = this.items.length * this.rowHeight + 'px';
  }
  setItems(items) { this.items = items; this.syncRowHeight(); this.render(true); }
  refresh() { this.syncRowHeight(); this.render(true); }
  render(force = false) {
    this.syncRowHeight();
    const st = this.scroller.scrollTop - this.host.offsetTop;
    const h = this.scroller.clientHeight || 800;
    const n = this.items.length;
    const start = Math.max(0, Math.floor(st / this.rowHeight) - this.overscan);
    const end = Math.min(n, Math.ceil((st + h) / this.rowHeight) + this.overscan);
    if (!force && start === this.range[0] && end === this.range[1]) return;
    const sameWindow = force && start === this.range[0] && end === this.range[1] && this.inner.childElementCount === (end - start);
    this.range = [start, end];
    if (sameWindow) {
      for (let i = start; i < end; i++) {
        const vrow = this.inner.children[i - start];
        const html = this.renderRow(this.items[i], i);
        const cur = vrow.firstElementChild;
        const next = document.createElement('div'); next.innerHTML = html;
        const row = next.firstElementChild;
        if (cur && row && cur.dataset.id === row.dataset.id) {
          cur.className = row.className;
          cur.innerHTML = row.innerHTML;
        } else vrow.innerHTML = html;
      }
      return;
    }
    let html = '';
    for (let i = start; i < end; i++) html += '<div class="vrow" style="transform:translateY(' + i * this.rowHeight + 'px)" data-index="' + i + '">' + this.renderRow(this.items[i], i) + '</div>';
    this.inner.innerHTML = html;
  }
  destroy() { this.scroller.removeEventListener('scroll', this.onScroll); this.ro.disconnect(); }
}

const HEB_RE = /[\u0590-\u05FF]/;
export function formatTitleHtml(raw) {
  const s = String(raw || '').trim();
  if (!HEB_RE.test(s)) return escapeHtml(s);
  const mParen = /^([\s\S]*?[\u0590-\u05FF][^(\-\u2013\u2014]*?)\s*\(([^)]+)\)\s*$/.exec(s);
  if (mParen && !HEB_RE.test(mParen[2])) {
    return '<bdi dir="rtl">' + escapeHtml(mParen[1].trim()) + '</bdi><span class="row-title-note"> – <bdi dir="ltr">' + escapeHtml(mParen[2].trim()) + '</bdi></span>';
  }
  const mDash = /^([\s\S]*?[\u0590-\u05FF][^\-\u2013\u2014]*?)\s*[\-\u2013\u2014]\s*([A-Za-z0-9][\s\S]*)$/.exec(s);
  if (mDash && !HEB_RE.test(mDash[2])) {
    return '<bdi dir="rtl">' + escapeHtml(mDash[1].trim()) + '</bdi><span class="row-title-note"> – <bdi dir="ltr">' + escapeHtml(mDash[2].trim()) + '</bdi></span>';
  }
  return '<bdi dir="rtl">' + escapeHtml(s) + '</bdi>';
}

export function trackRowHtml(t, ctx, { removable = false, editing = false, index = 0, total = 0, showJustAdded = false, inStack = false, inStackLast = false, swoop = false, stackIndex = 0, shiftY = 0 } = {}) {
  const st = ctx.store.stats(t.fileId);
  const isCur = ctx.engine.currentId === t.fileId;
  const playing = isCur && ctx.engine.isPlaying;
  const off = ctx.store.offline.has(t.fileId);
  const dling = ctx.store.downloading.has(t.fileId);
  const justAdded = showJustAdded && isJustAdded(t, { extraIds: extraIdSet(ctx.store.extraTracks), played: st.plays > 0, driveInfo: ctx.store.driveInfo });
  const uploaded = formatUploadedAgo(trackAddedAt(t, ctx.store.driveInfo));
  const source = escapeHtml(rowSource(t.model) || '');
  const archive = escapeHtml(t.archive || '');
  const sub = (source || '') + (archive ? '<span class="row-arch">' + (source ? ' · ' : '') + archive + '</span>' : '');
  const plays = Number(st.plays) || 0;
  const playsHtml = '<span class="row-plays' + (plays ? '' : ' zero') + '" data-testid="row-plays" title="' + plays + ' play' + (plays === 1 ? '' : 's') + '" aria-label="' + plays + ' play' + (plays === 1 ? '' : 's') + '">' + icon('play', 10) + '<span>' + plays + '</span></span>';
  const uploadedHtml = uploaded ? '<span class="row-up" data-testid="uploaded-ago">' + escapeHtml(uploaded) + '</span>' : '';
  const subHtml = (main, showPlays = false) => '<div class="row-sub">' + (showPlays ? playsHtml : '') + (main ? '<span class="row-sub-main">' + main + '</span>' : '') + uploadedHtml + '</div>';
  const dl = off ? '<button class="ic dl on" data-act="dl" aria-label="Downloaded — remove" title="Saved offline" data-testid="row-offline">' + icon('offline', 20) + '</button>'
    : dling ? '<button class="ic dl busy" data-act="dl" aria-label="Downloading">' + '<span class="spinner"></span></button>'
    : '<button class="ic dl" data-act="dl" aria-label="Download for offline" data-testid="row-download">' + icon('download', 19) + '</button>';
  if (editing) {
    // Edit mode (playlists): just reorder + remove, nothing else to mis-tap.
    return '<div class="row editing" data-id="' + escapeHtml(t.fileId) + '" data-testid="track-row">' + artHtml(t, 'sm') +
      '<div class="row-meta"><div class="row-title" dir="ltr">' + formatTitleHtml(t.title) + '</div>' + subHtml(sub) + '</div>' +
      '<button class="ic" data-act="up" aria-label="Move up" data-testid="row-up"' + (index === 0 ? ' disabled' : '') + '>' + icon('arrowUp', 19) + '</button>' +
      '<button class="ic" data-act="down" aria-label="Move down" data-testid="row-down"' + (index >= total - 1 ? ' disabled' : '') + '>' + icon('arrowDown', 19) + '</button>' +
      '<button class="ic danger" data-act="remove" aria-label="Remove from playlist" data-testid="row-remove">' + icon('trash', 18) + '</button></div>';
  }
  let animCls = '';
  let animStyle = '';
  if (swoop) {
    animCls = stackIndex === 0 ? ' apple-anchor' : ' apple-fan';
    if (stackIndex > 0) animStyle = ' style="--fan-y:' + (Math.min(stackIndex, 6) * 56) + 'px;--fan-d:' + (Math.min(stackIndex - 1, 5) * 30) + 'ms"';
  } else if (shiftY) {
    animCls = ' apple-shift';
    animStyle = ' style="--shift-y:' + shiftY + 'px"';
  }
  const showUpm = !ctx.session || canUseUpmaster(ctx.session);
  return '<div class="row' + (isCur ? ' current' : '') + (justAdded ? ' just-added' : '') + (inStack ? ' in-stack' : '') + (inStackLast ? ' in-stack-last' : '') + (showUpm ? ' has-upm' : '') + animCls + '"' + animStyle + ' data-id="' + escapeHtml(t.fileId) + '" data-testid="track-row">' +
    '<button class="row-art" data-act="play" aria-label="Play">' + artHtml(t, 'sm', isCur) + (justAdded ? '<i class="just-dot" data-testid="just-added" title="Just added" aria-label="Just added"></i>' : '') + '<span class="row-play">' + icon(playing ? 'pause' : 'play', 18) + '</span></button>' +
    '<div class="row-meta" data-act="play"' + (!ctx.session || canEditLibrary(ctx.session) ? ' title="Double-tap to edit"' : '') + '><div class="row-title" dir="ltr">' + formatTitleHtml(t.title) + '</div>' + subHtml(sub, true) + '</div>' +
    (() => {
      const showMm = !!(ctx.ui && ctx.ui.showOwnerRatings && ctx.session && !isAdminSession(ctx.session));
      const mmR = showMm ? (Number(t.mmRating) || 0) : 0;
      const mmLk = showMm && !!t.mmLiked;
      const heartInner = mmLk
        ? '<span class="mm-heart-bg" aria-hidden="true">' + icon('heartFill', 23) + '</span><span class="heart-fg">' + icon(st.liked ? 'heartFill' : 'heart', 18) + '</span>'
        : icon(st.liked ? 'heartFill' : 'heart', 19);
      const msgs = (ctx.messages && ctx.messages.get(t.fileId)) || [];
      const isAdm = isAdminSession(ctx.session);
      const myUid = ctx.session && ctx.session.uid;
      const hasMsg = msgs.length > 0;
      const hasUnread = isAdm && msgs.some((m) => !m.readByAdmin && m.uid !== myUid);
      const msgLabel = isAdm
        ? (hasUnread ? 'Unread song message' : (hasMsg ? 'View song messages' : 'Add song note'))
        : (hasMsg ? 'View or edit your note' : 'Message MusicMan about this song');
      const msgBtn = '<button class="ic msg' + (hasMsg ? ' on' : '') + (hasUnread ? ' unread' : '') + '" data-act="msg" aria-label="' + msgLabel + '" title="' + msgLabel + '" data-testid="row-msg"' + (hasUnread ? ' data-unread="1"' : '') + '>' +
        icon(hasMsg ? 'msgFill' : 'msg', 18) +
        (hasUnread ? '<i class="msg-dot" data-testid="msg-dot" aria-hidden="true"></i>' : '') +
        '</button>';
      return starsHtml(st.rating, { size: 15, cls: 'row-stars', mmRating: mmR }) +
        '<div class="row-tail">' +
        '<button class="ic heart' + (st.liked ? ' on' : '') + (mmLk ? ' mm-liked' : '') + '" data-act="like" aria-pressed="' + st.liked + '" aria-label="' + (st.liked ? 'Unlike' : 'Like') + (mmLk ? ' (MusicMan liked)' : '') + '" data-testid="row-heart"' + (mmLk ? ' data-mm-liked="1"' : '') + '>' + heartInner + '</button>' +
        msgBtn;
    })() +
    (showUpm ? '<button class="ic upmaster" data-act="upmaster" aria-label="Upmaster this song AI" title="Upmaster this song AI" data-testid="row-upmaster">' + icon('upmaster', 19) + '</button>' : '') +
    dl +
    '<span class="row-dur">' + escapeHtml(t.durationText || '') + '</span>' +
    '<button class="ic more" data-act="more" aria-label="More actions" data-testid="row-more">' + icon('more', 19) + '</button>' +
    '</div></div>';
}


export function stackRowHtml(item, ctx, { swoop = false, shiftY = 0 } = {}) {
  const lead = item.lead;
  const totalPlays = item.tracks.reduce((sum, t) => sum + (Number(ctx.store.stats(t.fileId).plays) || 0), 0);
  const hasCur = item.tracks.some((t) => ctx.engine.currentId === t.fileId);
  const playing = hasCur && ctx.engine.isPlaying;
  const source = escapeHtml(rowSource(lead.model) || '');
  const playsHtml = '<span class="row-plays' + (totalPlays ? '' : ' zero') + '" data-testid="stack-plays" title="' + totalPlays + ' total play' + (totalPlays === 1 ? '' : 's') + '">' + icon('play', 10) + '<span>' + totalPlays + '</span></span>';
  const subText = item.count + ' songs' + (source ? ' · ' + source : '');
  const showMm = !!(ctx.ui && ctx.ui.showOwnerRatings && ctx.session && !isAdminSession(ctx.session));
  let maxOwn = 0, maxMm = 0, anyLiked = false, anyMmLiked = false;
  for (const t of item.tracks) {
    const st = ctx.store.stats(t.fileId);
    if ((st.rating || 0) > maxOwn) maxOwn = st.rating || 0;
    if (st.liked) anyLiked = true;
    if (showMm) {
      const mr = Number(t.mmRating) || 0;
      if (mr > maxMm) maxMm = mr;
      if (t.mmLiked) anyMmLiked = true;
    }
  }
  const peak = Math.max(maxOwn, maxMm);
  const showUpm = !ctx.session || canUseUpmaster(ctx.session);
  let stars = '';
  if (peak > 0) {
    for (let i = 1; i <= 5; i++) {
      const on = i <= maxOwn;
      const isMm = showMm && i <= maxMm;
      const filled = on || isMm;
      const inner = isMm
        ? '<span class="mm-star-bg" aria-hidden="true">' + icon('star', 22) + '</span><span class="star-fg">' + icon('star', on ? 13 : 15) + '</span>'
        : icon('star', 15);
      stars += '<span class="st-star' + (on ? ' on' : '') + (isMm ? ' mm' : '') + (filled ? '' : ' empty') + '">' + inner + '</span>';
    }
  }
  const tipParts = [];
  if (maxOwn) tipParts.push('Contains songs up to ' + maxOwn + '★');
  if (maxMm) tipParts.push('MusicMan up to ' + maxMm + '★');
  if (anyLiked || anyMmLiked) tipParts.push('Has liked take');
  const stackRatingHtml = '<span class="stack-rating' + (peak > 0 ? ' has-peak' : '') + '" data-testid="stack-rating" data-stack-toggle="' + escapeHtml(item.key) + '" title="' + escapeHtml(tipParts.join(' · ') || 'No rated songs in stack yet') + '" aria-label="' + escapeHtml(tipParts.join(', ') || 'Unrated stack') + '">' + stars + '</span>';
  let stackHeartHtml = '';
  if (anyLiked || anyMmLiked) {
    const hInner = anyMmLiked
      ? '<span class="mm-heart-bg" aria-hidden="true">' + icon('heartFill', 21) + '</span><span class="heart-fg">' + icon(anyLiked ? 'heartFill' : 'heart', 17) + '</span>'
      : icon('heartFill', 18);
    stackHeartHtml = '<span class="st-heart' + (anyLiked ? ' on' : '') + (anyMmLiked ? ' mm-liked' : '') + '" data-stack-toggle="' + escapeHtml(item.key) + '" title="Contains a liked song">' + hInner + '</span>';
  }
  const depth = item.count >= 3 ? '3' : '2';
  const animCls = swoop ? ' apple-gather' : (shiftY ? ' apple-shift' : '');
  const animStyle = !swoop && shiftY ? ' style="--shift-y:' + shiftY + 'px"' : '';
  return '<div class="row row-stack' + (hasCur ? ' current' : '') + (showUpm ? ' has-upm' : '') + animCls + '"' + animStyle + ' data-depth="' + depth + '" data-id="stack:' + escapeHtml(item.key) + '" data-stack-key="' + escapeHtml(item.key) + '" data-testid="stack-row">' +
    '<button class="row-art" data-stack-play="' + escapeHtml(item.key) + '" aria-label="Play stack">' + artHtml(lead, 'sm', hasCur) + '<span class="row-play">' + icon(playing ? 'pause' : 'play', 18) + '</span></button>' +
    '<div class="row-meta" data-stack-toggle="' + escapeHtml(item.key) + '" role="button" tabindex="0" aria-expanded="false">' +
      '<div class="row-title" dir="ltr">' + formatTitleHtml(item.label) + '</div>' +
      '<div class="row-sub">' + playsHtml + '<span class="row-sub-main">' + subText + '</span></div>' +
    '</div>' +
    stackRatingHtml +
    '<div class="row-tail stack-tail">' +
      stackHeartHtml +
      '<button type="button" class="stack-pill" data-stack-toggle="' + escapeHtml(item.key) + '" data-testid="stack-expand" aria-label="Expand ' + escapeHtml(item.label) + ' stack">' +
        '<span>' + item.count + '</span>' + icon('chevronDown', 14) +
      '</button>' +
    '</div>' +
    '</div>';
}

export function stackHeaderHtml(item, { swoop = false, shiftY = 0 } = {}) {
  const animCls = swoop ? ' apple-head-in' : (shiftY ? ' apple-shift' : '');
  const animStyle = !swoop && shiftY ? ' style="--shift-y:' + shiftY + 'px"' : '';
  return '<div class="row row-stack-head' + animCls + '"' + animStyle + ' data-id="stack-head:' + escapeHtml(item.key) + '" data-stack-key="' + escapeHtml(item.key) + '" data-testid="stack-header">' +
    '<div class="stack-head-main" data-stack-toggle="' + escapeHtml(item.key) + '" role="button" tabindex="0" aria-expanded="true">' +
      '<span class="stack-head-ic">' + icon('layers', 16) + '</span>' +
      '<span class="stack-head-title" dir="ltr">' + formatTitleHtml(item.label) + '</span>' +
      '<span class="stack-head-cnt">' + item.count + ' songs</span>' +
    '</div>' +
    '<button type="button" class="stack-pill open" data-stack-toggle="' + escapeHtml(item.key) + '" data-testid="stack-collapse" aria-label="Collapse ' + escapeHtml(item.label) + ' stack">' +
      '<span>Show less</span>' + icon('chevronUp', 14) +
    '</button>' +
  '</div>';
}

// Wire delegated row actions for a list host.
export function bindRowActions(host, ctx, getList, extra = {}) {
  const doubleTap = makeDoubleTap();
  let tapToggled = false; // did the first tap of a pair play/pause the current song?
  host.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]'); if (!btn) return;
    const row = btn.closest('.row'); if (!row) return;
    const id = row.dataset.id; const act = btn.dataset.act;
    e.stopPropagation();
    // Double-tap a title to edit it. The first tap still plays (instant), the second opens Song Info.
    if (act === 'play' && e.target.closest('.row-meta') && ctx.actions.editSong && (!ctx.session || canEditLibrary(ctx.session))) {
      if (doubleTap(id)) { if (tapToggled) ctx.engine.toggle(); tapToggled = false; ctx.actions.editSong(id); return; }
      tapToggled = ctx.engine.currentId === id;
    }
    if (act === 'play') {
      if (ctx.engine.currentId === id) { ctx.engine.toggle(); return; }
      const ids = getList().map((t) => t.fileId);
      ctx.engine.playList(ids, Math.max(0, ids.indexOf(id)), { shuffle: false });
    } else if (act === 'rate') ctx.actions.rate(id, Number(btn.dataset.v));
    else if (act === 'like') ctx.actions.toggleLike(id);
    else if (act === 'msg') ctx.actions.openMessage && ctx.actions.openMessage(id);
    else if (act === 'upmaster') ctx.actions.upmasterSong && ctx.actions.upmasterSong(id);
    else if (act === 'dl') ctx.actions.toggleDownload(id);
    else if (act === 'more') ctx.actions.trackMenu(btn, id, extra);
    else if (act === 'remove' && extra.onRemove) extra.onRemove(id);
    else if ((act === 'up' || act === 'down') && extra.onMove) { const vr = btn.closest('.vrow'); const i = vr ? Number(vr.dataset.index) : -1; if (i >= 0) extra.onMove(i, act === 'up' ? i - 1 : i + 1); }
  });
}
