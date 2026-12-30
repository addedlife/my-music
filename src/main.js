import './styles.css';
import * as idb from './storage/idb.js';
import { store } from './state/store.js';
import * as C from './state/crdt.js';
import { MockDriveAdapter } from './drive/mockDriveAdapter.js';
import { GoogleDriveAdapter } from './drive/googleDriveAdapter.js';
import { RemoteLibraryAdapter } from './drive/remoteLibraryAdapter.js';
import { AuthClient } from './auth/authClient.js';
import { isAdminSession, canViewAdmin, canUseUpmaster, canEditLibrary, dbNameForSession, purgeUserCaches } from './auth/roles.js';
import { renderAuthGate } from './ui/authView.js';
import { adminView } from './ui/adminView.js';
import { SyncManager } from './sync/syncManager.js';
import { DownloadManager } from './offline/downloadManager.js';
import { PlayerEngine } from './audio/playerEngine.js';
import { preparePlayableBlob } from './audio/audioBlob.js';
import { art } from './art/artManager.js';
import { filterTracks, sortTracks, defaultFilters, selectedModels, librarySortOpts } from './library/query.js';
import { rowSource } from './utils/normalize.js';
import { icon } from './ui/icons.js';
import { $, $$, toast, menu, modal, promptText, confirmBox, downloadBlob, fmtBytes } from './ui/components.js';
import { driveFileUrl, openDriveFile, safeTrackFilename, makeAudioFile, canShareFile } from './drive/fileActions.js';
import { saveBlobToFolder } from './drive/downloadFolder.js';
import { trackMenuItems } from './ui/trackMenu.js';
import { sunoSongUrl, openSunoSong } from './suno/songLink.js';
import { libraryView, playlistsView, metricsView, offlineView } from './ui/views.js';
import { mountPlayer } from './ui/player.js';
import { getConfig, consumeSetupHash, openSetupModal } from './ui/setup.js';
import { consumePairHash } from './drive/proxySession.js';
import { EditManager } from './edit/editManager.js';
import { DriveThumbnails } from './drive/thumbnails.js';
import { openEditSheet } from './ui/editSheet.js';
import { mountBuglog } from './buglog/ui.js';
import { openMusicManagerHookSettings, openUpmasterModal } from './upmaster/ui.js';
import { hasWorkingUpmasterJobs, markUpmasterPlayedIfMatchesTrack } from './upmaster/status.js';
import { computeStale, canAutoRefresh } from './offline/staleness.js';
import { initUpdates, mountUpdates, versionLabelHtml } from './ui/update.js';
import { installNoDrift, resetSideways } from './ui/noDrift.js';

const params = new URLSearchParams(location.search);
const DEMO_MODE = params.get('demo');
const DEMO = DEMO_MODE === '1' || DEMO_MODE === 'real';
const DEMO_ROLE = params.get('role') || '';
const authClient = new AuthClient({ demo: DEMO, demoRole: DEMO_ROLE });
idb.setDbName(dbNameForSession({ demoMode: DEMO_MODE || '' }));
const setupImported = consumeSetupHash();
const pairImported = DEMO ? '' : consumePairHash();
let adapter = DEMO ? new MockDriveAdapter({ real: DEMO_MODE === 'real' }) : new GoogleDriveAdapter(getConfig());
const sync = new SyncManager({ adapter, store });
art.attach({ adapter, getTrack: (id) => store.byId.get(id), getInfo: (id) => store.driveInfo.get(id), concurrency: 3 });
const thumbs = new DriveThumbnails({ adapter, art, tracks: () => store.tracks, gapMs: DEMO ? 20 : 350 });
const edits = new EditManager({ adapter, store, onExtraChanged: () => sync.pushExtra() });
const downloads = new DownloadManager({ adapter, store, concurrency: 6, onBlob: (t, blob) => art.request(t, { high: false, blob }).catch(() => {}) });

const BASE_TABS = [['library', 'Library', 'library'], ['playlists', 'Playlists', 'playlist'], ['metrics', 'Metrics', 'chart'], ['offline', 'Settings', 'gear']];
const activeTabs = () => canViewAdmin(ctx.session) ? [...BASE_TABS, ['admin', 'Admin', 'shield']] : BASE_TABS;

const ctx = {
  store, adapter, sync, downloads, edits, thumbs, auth: authClient, session: null, engine: null, actions: {}, messages: new Map(),
  ui: { tab: 'library', playlistDetail: null, showOwnerRatings: false, splitOwnerRatings: false, library: { query: '', filters: defaultFilters(), sort: 'newest' } },
  view: null,
  nav(tab, detail = null) { ctx.ui.tab = tab; ctx.ui.playlistDetail = tab === 'playlists' ? detail : null; renderView(); },
  rerender() { renderView(); },
  refreshRows() { if (ctx.view && ctx.view.refreshRows) ctx.view.refreshRows(); },
};

function artworkUrl(size) { return new URL('./icon-' + (size >= 512 ? 512 : 192) + '.png', location.href).href; }

const trustBlobSize = () => adapter.kind !== 'mock'; // the demo adapter's "files" are synthetic, so their sizes mean nothing
const wantSize = (t) => { const d = store.driveInfo.get(t.fileId); return (d && d.size) || t.size || 0; };
const srcInfo = (t) => { const d = store.driveInfo.get(t.fileId); return { srcSize: (d && d.size) || t.size || 0, srcMod: (d && d.modifiedTime) || '', srcMd5: (d && d.md5) || '' }; };

const refreshing = new Set();
// A cached copy that Drive says was replaced: fetch the new one quietly for next time, never blocking playback.
function refreshStaleLater(track) {
  const id = track.fileId;
  if (refreshing.has(id) || !adapter.hasValidToken() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  refreshing.add(id);
  adapter.fetchAudio(id).then(async (raw) => {
    const fresh = await preparePlayableBlob(raw, { filename: track.filename, allowSmall: adapter.kind === 'mock' });
    if (store.offline.has(id)) { await idb.putPinned(id, fresh, srcInfo(track)); store.stale.delete(id); }
    else await idb.putLru(id, fresh).catch(() => {});
    store.stale.delete(id);
    art.request(track, { high: false, blob: fresh }).catch(() => {});
  }).catch(() => {}).finally(() => refreshing.delete(id));
}

async function resolveBlob(track, signal, { fresh = false } = {}) {
  const blobOpts = { filename: track.filename, allowSmall: adapter.kind === 'mock' };
  if (!fresh) {
    const cached = await idb.getCached(track.fileId);
    if (cached) {
      try {
        // Materialize an in-memory Blob with a verified audio MIME type (avoids iOS Safari IDB-Blob and MIME failures).
        const playable = await preparePlayableBlob(cached, blobOpts);
        // Play the local copy immediately, even when it looks stale (the Drive file was replaced since it
        // was saved). The fresh copy is fetched in the background and used from the next play on.
        const stale = store.stale.has(track.fileId) || (trustBlobSize() && wantSize(track) && playable.size !== wantSize(track) && !store.offline.has(track.fileId));
        if (stale) refreshStaleLater(track);
        return playable;
      } catch {
        // Corrupt or unreadable cached copy: drop from auto-cache and re-fetch fresh from Drive.
        idb.deleteLru([track.fileId]).catch(() => {});
      }
    }
  } else {
    idb.deleteLru([track.fileId]).catch(() => {});
  }
  const raw = await adapter.fetchAudio(track.fileId, signal);
  const blob = await preparePlayableBlob(raw, blobOpts);
  art.request(track, { high: true, blob }).catch(() => {}); // the whole file is already here: read its cover for free
  if (store.offline.has(track.fileId)) {
    idb.putPinned(track.fileId, blob, srcInfo(track)).then(() => store.stale.delete(track.fileId)).catch(() => {});
  } else {
    idb.putLru(track.fileId, blob).then(() => idb.lruInfo()).then((i) => { store.lruIds = new Set(i.ids); }).catch(() => {});
  }
  return blob;
}

// Work out which offline copies no longer match Drive; quietly refresh them when that is cheap (Wi-Fi / desktop), else on next play.
ctx.offlinePolicy = { auto: true };
let staleT = 0;
async function recomputeStale() {
  try {
    const recs = await idb.pinnedRecords();
    store.stale = new Set(computeStale(recs, store.byId, store.driveInfo, { trustBlobSize: trustBlobSize() }));
    store.emit('offline');
    if (store.stale.size && ctx.offlinePolicy.auto && canAutoRefresh() && adapter.hasValidToken()) downloads.refreshStale([...store.stale]);
  } catch {}
}
const recomputeStaleSoon = () => { clearTimeout(staleT); staleT = setTimeout(recomputeStale, 400); };
ctx.recomputeStale = recomputeStale;

// ---------- actions ----------

function setMessagesList(list) {
  const map = new Map();
  for (const m of (list || [])) {
    if (!m || !m.trackId) continue;
    const arr = map.get(m.trackId) || [];
    arr.push(m);
    map.set(m.trackId, arr);
  }
  ctx.messages = map;
  ctx.refreshRows();
}

async function loadMessages() {
  if (!authClient || !authClient.session || authClient.session.status !== 'active') return;
  try {
    const res = await authClient.apiFetch('/messages');
    if (res && res.ok && Array.isArray(res.messages)) setMessagesList(res.messages);
  } catch {}
}
ctx.loadMessages = loadMessages;

const A = ctx.actions;
A.rate = (id, v) => { const cur = store.stats(id).rating; const nv = cur === v ? 0 : v; store.mutate((s) => C.setRating(s, id, nv)); };
A.openMessage = async (id) => {
  const t = store.byId.get(id);
  if (!t) return;
  const isAdm = isAdminSession(ctx.session);
  const myUid = (ctx.session && ctx.session.uid) || 'local';
  const existing = (ctx.messages.get(id) || []).slice();
  const listenerMsgs = existing.filter((m) => m.uid !== myUid);
  const myMsg = existing.find((m) => m.uid === myUid);

  // If admin opens a song with unread listener messages, mark them read right away.
  if (isAdm && listenerMsgs.some((m) => !m.readByAdmin)) {
    for (const m of listenerMsgs) m.readByAdmin = true;
    ctx.refreshRows();
    if (authClient && authClient.session) {
      authClient.apiFetch('/messages/read', { method: 'POST', body: { trackId: id } }).catch(() => {});
    }
  }

  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const fmtTime = (ms) => {
    if (!ms) return '';
    try { return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
    catch { return ''; }
  };

  let incomingHtml = '';
  if (isAdm && listenerMsgs.length) {
    incomingHtml = '<div class="msg-list" data-testid="msg-incoming-list">' + listenerMsgs.map((m) =>
      '<div class="msg-card' + (!m.readAt ? ' new' : '') + '">' +
        '<div class="msg-card-head"><span class="msg-card-who">' + esc(m.displayName || m.email || 'Listener') + '</span><span>' + fmtTime(m.updatedAt) + '</span></div>' +
        '<div class="msg-card-body">' + esc(m.text) + '</div>' +
      '</div>'
    ).join('') + '</div>';
  } else if (isAdm) {
    incomingHtml = '<p class="muted" style="margin:0 0 10px">No listener messages on this song yet.</p>';
  }

  const placeholder = isAdm
    ? 'Add your own note about this song...'
    : 'Write a message to MusicMan about this song (it also stays saved here as your note)...';
  const bodyHtml =
    '<p class="muted" style="margin:0 0 10px;font-weight:600;color:var(--fg)">' + esc(t.title) + '</p>' +
    incomingHtml +
    '<textarea class="msg-textarea" data-testid="msg-input" placeholder="' + placeholder + '">' + esc(myMsg ? myMsg.text : '') + '</textarea>' +
    '<p class="msg-hint">' + (isAdm ? 'Your personal note stays saved on this song.' : 'Sent to MusicMan and kept here as your note.') + '</p>';

  const acts = [{ id: 'cancel', label: 'Close' }];
  if (myMsg) acts.push({ id: 'clear', label: 'Clear', testid: 'msg-clear' });
  acts.push({ id: 'save', label: isAdm ? 'Save note' : (myMsg ? 'Update & send' : 'Send to MusicMan'), primary: true, testid: 'msg-send' });

  let draftText = myMsg ? myMsg.text : '';
  const r = await modal({
    title: isAdm ? 'Song messages & note' : (myMsg ? 'Your song note' : 'Message MusicMan'),
    testid: 'msg-modal',
    body: bodyHtml,
    actions: acts,
    onMount: (wrap) => {
      const ta = wrap.querySelector('[data-testid="msg-input"]');
      if (ta) {
        ta.oninput = () => { draftText = ta.value; };
        setTimeout(() => ta.focus(), 30);
      }
    },
  });
  if (!r || r.action === 'cancel') return;
  const textToSave = r.action === 'clear' ? '' : String(draftText || '').trim();
  try {
    let savedMsg = null;
    if (authClient && authClient.session && authClient.session.status === 'active') {
      const res = await authClient.apiFetch('/messages', {
        method: 'POST',
        body: { trackId: id, trackTitle: t.title || '', text: textToSave },
      });
      if (!res || !res.ok) throw new Error((res && res.error) || 'Could not save message');
      savedMsg = res.message || null;
    } else if (textToSave) {
      savedMsg = { trackId: id, uid: myUid, displayName: 'You', text: textToSave, updatedAt: Date.now(), readByAdmin: isAdm };
    }
    const nextArr = existing.filter((m) => m.uid !== myUid);
    if (savedMsg) nextArr.unshift(savedMsg);
    if (nextArr.length) ctx.messages.set(id, nextArr);
    else ctx.messages.delete(id);
    ctx.refreshRows();
    toast(textToSave ? (isAdm ? 'Note saved' : 'Sent to MusicMan') : 'Note cleared');
  } catch (err) {
    toast((err && err.message) || 'Could not save message', { kind: 'err' });
  }
};

A.toggleLike = (id) => { const l = !store.stats(id).liked; store.mutate((s) => C.setLiked(s, id, l)); if (l) toast('Added to Liked'); };
A.openMusicManagerSettings = () => { if (!canUseUpmaster(ctx.session)) return; openMusicManagerHookSettings({ sync: () => ctx.buglog && ctx.buglog.sync(), onSaved: () => ctx.view && ctx.view.onSync && ctx.view.onSync() }); };
A.upmasterSong = (id) => {
  if (!canUseUpmaster(ctx.session)) return;
  const track = store.byId.get(id);
  if (!track) return;
  openUpmasterModal({
    track,
    stats: store.stats(id),
    sync: () => ctx.buglog && ctx.buglog.sync(),
    onSettingsSaved: () => ctx.view && ctx.view.onSync && ctx.view.onSync(),
    tracks: store.tracks,
    byId: store.byId,
    onPlayTrack: (fid) => A.play([fid], 0),
    onStatusChanged: A.onUpmasterChanged,
  });
};
A.setNotes = (id, notes) => store.mutate((s) => C.setNotes(s, id, notes));
A.downloadFile = async (id) => {
  const track = store.byId.get(id);
  if (!track) return;
  const filename = safeTrackFilename(track);
  const wasCached = store.offline.has(id) || store.lruIds.has(id);
  if (!wasCached) toast('Downloading MP3…');
  try {
    const blob = await resolveBlob(track);
    try {
      const res = await saveBlobToFolder(filename, blob);
      if (res && res.saved) {
        toast('Saved ' + filename + ' to ' + res.folderLabel);
        return;
      }
    } catch {}
    downloadBlob(filename, blob);
    toast('Saved ' + filename + ' to Downloads');
  } catch (e) {
    toast((e && e.message) || 'Could not download file', { kind: 'err' });
  }
};
A.showInDrive = (id) => {
  const track = store.byId.get(id);
  const url = driveFileUrl(track);
  if (!url) { toast('No Google Drive file linked', { kind: 'err' }); return; }
  openDriveFile(url);
};
A.shareSong = async (id) => {
  const track = store.byId.get(id);
  if (!track) return;
  const shareUrl = driveFileUrl(track, { share: true });
  const title = track.title || safeTrackFilename(track);
  const filename = safeTrackFilename(track);
  const supportsFileShareApi = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  if (supportsFileShareApi) {
    const wasCached = store.offline.has(id) || store.lruIds.has(id);
    if (!wasCached) toast('Preparing MP3 to share…');
    try {
      const blob = await resolveBlob(track);
      const file = makeAudioFile(blob, track);
      if (canShareFile(file)) {
        try {
          await navigator.share({ files: [file], title });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
          // iOS Safari expires the tap gesture after async Drive fetch: offer a 1-tap share button.
          const acts = [{ id: 'cancel', label: 'Cancel' }];
          if (shareUrl) acts.push({ id: 'drive', label: 'Share in Drive', testid: 'share-drive-btn' });
          acts.push({ id: 'share', label: 'Share MP3', primary: true, testid: 'share-file-btn' });
          await modal({
            title: 'Ready to share',
            testid: 'share-modal',
            body: '<p class="muted">Tap Share MP3 to open your share sheet with ' + filename.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '.</p>',
            actions: acts,
            onMount: (wrap, close) => {
              const btn = wrap.querySelector('[data-res="share"]');
              if (btn) btn.onclick = async () => {
                try { await navigator.share({ files: [file], title }); close({ action: 'share' }); }
                catch (e2) { if (!e2 || e2.name !== 'AbortError') toast('Could not open share sheet', { kind: 'err' }); close(null); }
              };
              const dbtn = wrap.querySelector('[data-res="drive"]');
              if (dbtn && shareUrl) dbtn.onclick = () => { openDriveFile(shareUrl); close({ action: 'drive' }); };
            },
          });
          return;
        }
      }
    } catch (e) {
      if (!shareUrl) { toast((e && e.message) || 'Could not prepare file to share', { kind: 'err' }); return; }
    }
  }
  const acts = [{ id: 'cancel', label: 'Cancel' }, { id: 'dl', label: 'Download MP3', testid: 'share-dl-btn' }];
  if (shareUrl) {
    acts.push({ id: 'copy', label: 'Copy Drive Link', testid: 'share-copy-btn' });
    acts.push({ id: 'drive', label: 'Share in Drive', primary: true, testid: 'share-drive-btn' });
  }
  const r = await modal({
    title: 'Share song',
    testid: 'share-modal',
    body: '<p class="muted">Open this song in Google Drive to share it, copy its Drive link, or save the MP3 file to your device.</p>',
    actions: acts,
  });
  if (!r) return;
  if (r.action === 'drive' && shareUrl) openDriveFile(shareUrl);
  else if (r.action === 'copy' && shareUrl) {
    try { await navigator.clipboard.writeText(shareUrl); toast('Drive link copied'); }
    catch { toast('Could not copy link', { kind: 'err' }); }
  } else if (r.action === 'dl') A.downloadFile(id);
};
A.toggleDownload = async (id) => {
  if (store.offline.has(id)) { await downloads.remove(id); toast('Removed from offline', { action: 'Undo', onAction: () => downloads.enqueue([id]) }); return; }
  if (!store.downloading.has(id)) downloads.enqueue([id]);
  A.downloadFile(id);
};
A.downloadMany = async (ids, label) => {
  const todo = ids.filter((id) => !store.offline.has(id));
  if (!todo.length) { toast('Already saved offline'); return; }
  const need = todo.reduce((a, id) => a + ((store.byId.get(id) || {}).size || 5e6), 0);
  const est = await idb.storageEstimate();
  if (est.quota && need > est.quota - est.usage) {
    if (!(await confirmBox('Not enough space?', 'These ' + todo.length + ' songs need about ' + fmtBytes(need) + ', but only ' + fmtBytes(est.quota - est.usage) + ' looks free. Download as many as fit?', { ok: 'Download anyway' }))) return;
  }
  idb.requestPersist();
  const n = downloads.enqueue(todo);
  toast('Downloading ' + n + ' song' + (n === 1 ? '' : 's') + (label ? ' (' + label + ')' : ''));
};
A.currentFilteredIds = () => { const u = ctx.ui.library; return sortTracks(filterTracks(store.tracks, { query: u.query, filters: u.filters, stateTracks: store.state.tracks, offlineIds: store.offline, searchIndex: store.search }), u.sort, store.state.tracks, librarySortOpts(store)).map((t) => t.fileId); };
A.newPlaylist = async (withTrack) => {
  const name = await promptText('New Playlist', { placeholder: 'Playlist name', ok: 'Create' });
  if (!name) return null;
  const p = store.mutate((s) => { const pl = C.createPlaylist(s, name); if (withTrack) C.addToPlaylist(s, pl.id, withTrack); return pl; });
  toast(withTrack ? 'Added to “' + name + '”' : 'Playlist created');
  return p;
};
A.removeFromPlaylist = (pid, tid) => store.mutate((s) => C.removeFromPlaylist(s, pid, tid));
A.moveInPlaylist = (pid, from, to) => store.mutate((s) => C.movePlaylistTrack(s, pid, from, to));
A.filterSummary = () => {
  const u = ctx.ui.library; const f = u.filters; const parts = [];
  if (u.query) parts.push('“' + u.query + '”');
  if (f.liked) parts.push('Liked'); if (f.unplayed) parts.push('Unplayed'); if (f.unrated) parts.push('Unrated'); if (f.offline) parts.push('Offline'); if (f.instrumental) parts.push('Instrumental');
  if (f.minRating) parts.push(f.minRating + '★ & up'); if (f.source) parts.push(f.source === 'suno' ? 'Suno' : 'SongGenerator'); const ms = selectedModels(f); if (ms.length) parts.push(ms.map(rowSource).join(', ')); if (f.archive) parts.push(f.archive);
  return parts.length ? parts.join(' · ') : 'All songs (no search or filters)';
};
A.playlistMenu = (anchor, pid, after) => {
  const p = store.state.playlists[pid]; if (!p) return;
  menu(anchor, [{ id: 'play', label: 'Play', icon: 'play' }, { id: 'shuffle', label: 'Shuffle', icon: 'shuffle' }, { id: 'download', label: 'Download offline', icon: 'download' }, { sep: true }, { id: 'rename', label: 'Rename', icon: 'edit', testid: 'pl-rename' }, { id: 'delete', label: 'Delete', icon: 'trash', danger: true, testid: 'pl-delete' }], async (v) => {
    const ids = p.trackIds.filter((id) => store.byId.has(id));
    if (v === 'play' && ids.length) ctx.engine.playList(ids, 0, { shuffle: false });
    if (v === 'shuffle' && ids.length) ctx.engine.playList(ids, 0, { shuffle: true });
    if (v === 'download') A.downloadMany(ids, 'playlist');
    if (v === 'rename') { const n = await promptText('Rename Playlist', { value: p.name }); if (n) { store.mutate((s) => C.renamePlaylist(s, pid, n)); after && after(); } }
    if (v === 'delete') { if (await confirmBox('Delete “' + p.name + '”?', 'The songs stay in your library.', { ok: 'Delete', danger: true })) { store.mutate((s) => C.deletePlaylist(s, pid)); toast('Playlist deleted'); if (ctx.ui.playlistDetail) ctx.nav('playlists'); else after && after(); } }
  }, { testid: 'playlist-menu' });
};
A.trackMenu = (anchor, id) => {
  const pls = C.livePlaylists(store.state);
  const off = store.offline.has(id);
  const liked = store.stats(id).liked;
  const track = store.byId.get(id);
  menu(anchor, trackMenuItems({ track, liked, offline: off, playlists: pls, permissions: ctx.session && ctx.session.permissions }), (v) => {
    if (v === 'next') { ctx.engine.playNext(id); toast('Playing next'); }
    else if (v === 'queue') { ctx.engine.addToQueue(id); toast('Added to queue'); }
    else if (v === 'dl') A.toggleDownload(id);
    else if (v === 'dlfile') A.downloadFile(id);
    else if (v === 'share') A.shareSong(id);
    else if (v === 'drive') A.showInDrive(id);
    else if (v === 'like') A.toggleLike(id);
    else if (v === 'upmaster') A.upmasterSong(id);
    else if (v === 'edit') A.editSong(id);
    else if (v === 'delete') A.deleteSong(id);
    else if (v === 'suno') { const url = sunoSongUrl(store.byId.get(id)); if (url) openSunoSong(url); }
    else if (v === 'newpl') A.newPlaylist([id]);
    else if (v.startsWith('pl:')) { const pid = v.slice(3); const n = store.mutate((s) => C.addToPlaylist(s, pid, [id])); toast(n ? 'Added to “' + store.state.playlists[pid].name + '”' : 'Already in that playlist'); }
  }, { testid: 'track-menu' });
};
A.openSetup = () => { if (!isAdminSession(ctx.session)) return; openSetupModal(); };
A.signOut = async () => { if (adapter.isAccountToken && adapter.isAccountToken()) adapter.clearToken(); await authClient.signOut(); await purgeUserCaches({ engine: ctx.engine, art, reload: true }); };
const askGoogleTap = () => toast('Google Drive needs you to sign in', { action: 'Sign in', onAction: () => A.connect({ direct: true }), timeout: 10000 });
A.connect = async (opts) => {
  try {
    const direct = !!(opts && opts.direct === true);
    if (adapter.reconnect) { if (!(await adapter.reconnect({ direct }))) { askGoogleTap(); renderBanner(); return; } }
    else await adapter.connect();
    toast('Connected to Google Drive'); renderBanner(); await sync.fullSync(); edits.process(); }
  catch (e) {
    if (!(e && e.code && Date.now() - (A._connectErrAt || 0) < 2600)) toast(e.message || 'Could not connect', { kind: 'err' });
    if (e && e.code) A._connectErrAt = Date.now();
  }
  renderBanner();
};
A.linkProxySession = async (sessionToken) => {
  const token = String(sessionToken || '').trim();
  if (!token) { toast('Paste the sign-in code first', { kind: 'err' }); return false; }
  if (!adapter.saveProxySession) return false;
  await adapter.saveProxySession(token);
  adapter.authRestoring = true;
  renderBanner();
  try {
    const ok = adapter.restoreSession ? await adapter.restoreSession() : adapter.hasValidToken();
    if (ok && adapter.hasValidToken()) {
      toast('This device will stay signed in to Google Drive');
      await sync.fullSync();
      edits.process();
      return true;
    }
    toast('Saved, but Google Drive did not reconnect yet', { kind: 'err' });
    return false;
  } catch (e) {
    toast((e && e.message) || 'Could not use that sign-in code', { kind: 'err' });
    return false;
  } finally {
    adapter.authRestoring = false;
    renderBanner();
  }
};
A.disconnectProxy = async () => {
  if (adapter.disconnectProxy) await adapter.disconnectProxy();
  else if (adapter.disconnect) adapter.disconnect();
  renderBanner();
  toast('This device is no longer staying signed in');
};
// ---------- song editing ----------
A.editSong = (id) => { if (!canEditLibrary(ctx.session)) return; openEditSheet(ctx, id); };
const editToast = (st) => {
  if (st === 'ok') toast('Saved to Drive');
  else if (st === 'needs-access') toast('Saved on this device. Allow editing so the app can update the file in Drive.', { action: 'Allow', onAction: () => A.allowEditing(), timeout: 8000 });
  else if (st === 'signed-out') toast('Saved on this device. Sign in to update Drive.', { action: 'Sign in', onAction: () => A.connect(), timeout: 6000 });
  else if (st === 'offline') toast('Saved on this device. Drive updates when you’re back online.');
  else if (st === 'error') toast(edits.status.message || 'Could not save to Drive', { kind: 'err', action: 'Retry', onAction: () => edits.process().then(editToast), timeout: 7000 });
};
// Must start inside a tap: Google's permission window opens right away.
A.allowEditing = ({ quiet = false } = {}) => {
  const p = adapter.requestEditAccess ? adapter.requestEditAccess() : Promise.resolve(true);
  return p.then(() => { if (!quiet) edits.process().then(editToast); return true; }, (e) => {
    if (!quiet) toast(e && e.name === 'EditAccessError' ? 'Editing wasn’t allowed, so Drive wasn’t changed. Your edits stay on this device.' : (e && e.message) || 'Could not get permission', { kind: 'err' });
    return false;
  });
};
// Delete for real: trash the Drive file and take the song out of the library for good (see sync.deleteTrack).
A.deleteSong = async (id) => {
  if (!canEditLibrary(ctx.session)) return;
  const track = store.byId.get(id);
  if (!track) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { toast('You are offline. Connect to delete a song from Drive.', { kind: 'err' }); return; }
  if (!adapter.hasValidToken()) { toast('Sign in to Google Drive to delete a song.', { action: 'Sign in', onAction: () => A.connect(), timeout: 6000 }); return; }
  if (adapter.hasEditAccess && !adapter.hasEditAccess()) {
    toast('Allow editing so the app can move the file to the Drive trash.', { action: 'Allow', timeout: 8000, onAction: async () => { if (await A.allowEditing({ quiet: true })) A.deleteSong(id); } });
    return;
  }
  const ok = await confirmBox('Delete “' + track.title + '”?', 'The Drive file goes to the trash, where it can be recovered for 30 days. The song leaves your library and playlists, and its downloaded copy on this device is removed.', { ok: 'Delete', danger: true });
  if (!ok) return;
  try {
    const { warnings } = await sync.deleteTrack(id);
    const inPlaylists = C.livePlaylists(store.state).filter((pl) => pl.trackIds.includes(id));
    if (inPlaylists.length) store.mutate((st) => { for (const pl of inPlaylists) C.removeFromPlaylist(st, pl.id, id); });
    await downloads.forget(id);
    await edits.drop(id);
    if (ctx.engine) ctx.engine.removeTrack(id);
    toast(warnings.length ? 'Song deleted. It will finish syncing to your other devices.' : 'Song deleted');
  } catch (e) {
    if (e && e.name === 'EditAccessError') toast('Allow editing so the app can move the file to the Drive trash.', { action: 'Allow', timeout: 8000, onAction: async () => { if (await A.allowEditing({ quiet: true })) A.deleteSong(id); } });
    else if (e && e.name === 'AuthRequiredError') toast('Sign in to Google Drive to delete a song.', { action: 'Sign in', onAction: () => A.connect(), timeout: 6000 });
    else toast((e && e.message) || 'Could not delete the song', { kind: 'err' });
  }
};
// Drive thumbnails: asks for the edit permission first when it is missing (called from a tap).
A.setDriveThumbnails = async () => {
  if (!thumbs.supported()) return;
  if (!adapter.hasValidToken()) { A.connect(); return; }
  if (!thumbs.allowed()) { const ok = await A.allowEditing({ quiet: false }); if (!ok || !thumbs.allowed()) return; }
  thumbs.run({ manual: true });
};
A.saveEdit = async (id, changes, access) => {
  if (!Object.keys(changes).length) { toast('No changes'); return; }
  await edits.save(id, changes, { process: false });
  if (access) await access;
  editToast(await edits.process());
};
A.ensureDrive = async () => {
  if (adapter.hasValidToken()) return true;
  if (adapter.restoreSession) {
    try { if (await adapter.restoreSession()) return true; } catch {}
  }
  return adapter.hasValidToken();
};
A.refreshLibrary = async () => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { toast('You are offline. Connect to refresh the library.', { kind: 'err' }); return; }
  if (!(await A.ensureDrive())) { toast('Reconnect Google Drive to refresh the library', { action: 'Reconnect', onAction: () => A.connect(), timeout: 6000 }); return; }
  try {
    await sync.refreshLibrary();
  } catch (e) {
    if (e && e.name === 'AuthRequiredError') toast('Reconnect Google Drive to refresh the library', { action: 'Reconnect', onAction: () => A.connect(), timeout: 6000 });
    else toast((e && e.message) || 'Could not refresh the library', { kind: 'err' });
  }
};
A.syncNow = async () => {
  if (!(await A.ensureDrive())) { askGoogleTap(); return; }
  try { await sync.syncNow(); toast('Synced'); } catch (e) { toast(e.message || 'Sync failed', { kind: 'err' }); }
};
A.syncNewFiles = async () => {
  if (!isAdminSession(ctx.session)) return;
  if (!(await A.ensureDrive())) { askGoogleTap(); return; }
  try { const n = await sync.syncNewFiles(); toast(n ? 'Added ' + n + ' new song' + (n === 1 ? '' : 's') : 'No new files found'); } catch (e) { toast(e.message || 'Failed', { kind: 'err' }); }
};
A.exportState = () => {
  downloadBlob('player-state-' + new Date().toISOString().slice(0, 10) + '.json', new Blob([JSON.stringify(store.state, null, 1)], { type: 'application/json' }));
  toast('State exported');
};
A.importState = async (file) => {
  try {
    const obj = C.sanitizeState(JSON.parse(await file.text()));
    const merged = C.mergePlayerState(store.state, obj); C.reconcileHistoryListen(merged); store.replaceState(merged);
    store.emit('dirty');
    toast('Backup imported and merged');
  } catch (e) { toast('That file is not a valid backup', { kind: 'err' }); }
};

// ---------- shell ----------
// iPad/iPhone Safari and Chrome: block pinch (gesture events) and any double-tap zoom the browser still tries.
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
installNoDrift(); // nothing scrolls sideways, and anything that drifts is put back at once
document.addEventListener('dblclick', (e) => { if (!e.target.closest('input,textarea,select,[contenteditable=true]')) e.preventDefault(); }, { passive: false });

function renderShell() {
  $('#app').innerHTML = '<div class="app">' +
    '<nav class="nav" aria-label="Main"><div class="brand"><span class="logo"><img src="./icon-192.png" alt=""></span><span>MusicMan</span></div>' +
    activeTabs().map(([id, l, ic]) => '<button class="tab" data-tab="' + id + '" data-testid="tab-' + id + '">' + icon(ic, 22) + '<span>' + l + '</span>' + (id === 'offline' ? '<i class="tab-dot" data-ver-dot data-testid="update-dot" hidden></i>' : '') + '</button>').join('') +
    '<div class="nav-foot">' + versionLabelHtml() + '<span class="nav-note" data-testid="mode-note">' + (DEMO ? (ctx.session && !isAdminSession(ctx.session) ? 'Listener · Demo' : 'Demo library') : (ctx.session && !isAdminSession(ctx.session) ? 'Listener · Read-only' : 'Private · Google Drive')) + '</span></div></nav>' +
    '<main class="main"><div id="banner"></div><div class="top-actions"><button class="ic glass" data-testid="theme-toggle" aria-label="Toggle light or dark theme">' + icon(document.documentElement.dataset.theme === 'light' ? 'moon' : 'sun', 19) + '</button></div><div id="view" class="view"></div></main>' +
    '<div id="mini" class="mini"></div></div><div id="sheet" class="sheet" hidden></div>';
  $('.nav').addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) ctx.nav(b.dataset.tab); });
  $('[data-testid="theme-toggle"]').onclick = (e) => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next; localStorage.setItem('dmp:theme', next);
    e.currentTarget.innerHTML = icon(next === 'light' ? 'moon' : 'sun', 19);
    $('meta[name=theme-color]').setAttribute('content', next === 'light' ? '#f7f5f2' : '#0e0d10');
  };
}

function renderView() {
  if (ctx.view && ctx.view.destroy) ctx.view.destroy();
  $$('.tab').forEach((b) => b.classList.toggle('on', b.dataset.tab === ctx.ui.tab));
  const root = $('#view');
  const fresh = document.createElement('div'); fresh.className = 'view-in'; fresh.dataset.testid = 'view-' + ctx.ui.tab;
  root.replaceChildren(fresh);
  if (ctx.ui.tab === 'admin' && !canViewAdmin(ctx.session)) ctx.ui.tab = 'library';
  const fn = { library: libraryView, playlists: playlistsView, metrics: metricsView, offline: offlineView, admin: adminView }[ctx.ui.tab];
  ctx.view = fn(ctx, fresh);
  resetSideways(); // every screen change starts at the left edge
}

function renderBanner() {
  const b = $('#banner');
  const need = !DEMO && adapter.isConfigured() && !adapter.hasValidToken() && !adapter.authRestoring;
  b.innerHTML = need ? '<div class="banner" data-testid="reconnect-banner"><span>' + icon('cloud', 18) + 'Offline mode — downloaded songs still play.</span><button class="btn primary sm" data-testid="reconnect">Reconnect Google Drive</button><button class="ic" data-x aria-label="Dismiss">' + icon('x', 16) + '</button></div>' : '';
  if (need) { b.querySelector('[data-testid="reconnect"]').onclick = () => A.connect(); b.querySelector('[data-x]').onclick = () => { b.innerHTML = ''; }; }
}

let appMounted = false;
function showGate() {
  if (ctx.engine) { try { ctx.engine.pause(); } catch {} }
  const toastsEl = document.getElementById('toasts');
  if (toastsEl) toastsEl.innerHTML = '';
  appMounted = false;
  renderAuthGate({
    root: $('#app'),
    authClient,
    onSignedIn: () => mountSignedInApp(),
    onSignOut: async () => { await authClient.signOut(); await purgeUserCaches({ reload: true }); },
  });
}

async function boot() {
  initUpdates();
  await authClient.init();
  authClient.onChange(() => {
    if (!authClient.isEnabled()) return;
    const st = authClient.session && authClient.session.status;
    if (appMounted && (!authClient.session || st !== 'active')) {
      showGate();
    }
  });
  if (authClient.isEnabled() && (!authClient.session || authClient.session.status !== 'active')) {
    renderAuthGate({
      root: $('#app'),
      authClient,
      onSignedIn: () => mountSignedInApp(),
      onSignOut: async () => { await authClient.signOut(); await purgeUserCaches({ reload: true }); },
    });
    document.documentElement.dataset.ready = '1';
    return;
  }
  return mountSignedInApp();
}

async function mountSignedInApp() {
  if (appMounted) return;
  appMounted = true;
  ctx.session = authClient.session;
  loadMessages();
  const isListener = !!(ctx.session && !isAdminSession(ctx.session));
  if (isListener) {
    ctx.ui.library.sort = 'rating';
    const uidKey = (ctx.session && ctx.session.uid) || 'anon';
    try {
      ctx.ui.showOwnerRatings = localStorage.getItem('dmp:showOwnerRatings:' + uidKey) !== '0';
      ctx.ui.splitOwnerRatings = localStorage.getItem('dmp:splitOwnerRatings:' + uidKey) === '1';
    } catch {
      ctx.ui.showOwnerRatings = true;
      ctx.ui.splitOwnerRatings = false;
    }
  } else {
    ctx.ui.showOwnerRatings = false;
    ctx.ui.splitOwnerRatings = false;
  }
  if (!DEMO && ctx.session && ctx.session.provider !== 'drive-legacy') {
    idb.setDbName(dbNameForSession({ demoMode: '', uid: ctx.session.uid }));
    if (isAdminSession(ctx.session) && adapter.useAccountTokens) adapter.useAccountTokens((o) => authClient.getOwnerDriveToken(o));
    if (!isAdminSession(ctx.session)) {
      adapter = new RemoteLibraryAdapter({ authClient });
      ctx.adapter = adapter;
      sync.adapter = adapter;
      downloads.adapter = adapter;
      art.attach({ adapter, getTrack: (id) => store.byId.get(id), getInfo: (id) => store.driveInfo.get(id), concurrency: 3 });
    }
  }
  renderShell();
  const [index, extra, state, deviceId, indexMeta, pinned, deleted] = await Promise.all([idb.metaGet('index'), idb.metaGet('extraTracks'), idb.metaGet('state'), idb.metaGet('deviceId'), idb.metaGet('indexMeta'), idb.pinnedIds(), idb.metaGet('deletedIds')]);
  store.deviceId = deviceId || (crypto.randomUUID ? crypto.randomUUID() : 'dev-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
  if (!deviceId) idb.metaSet('deviceId', store.deviceId);
  if (state) { try { store.state = C.sanitizeState(state); } catch {} }
  C.reconcileHistoryListen(store.state); // history from older versions only kept the first ~30 s of each play
  store.indexMeta = indexMeta || null;
  store.offline = new Set(pinned || []);
  if (deleted && deleted.length) store.setDeleted(deleted);
  await edits.init();
  store.setIndex(index || { tracks: [] }, extra || []);
  await Promise.race([art.init(), new Promise((r) => setTimeout(r, 1500))]); // cached covers are in memory before the first row renders
  await sync.init();

  ctx.engine = new PlayerEngine({
    getTrack: (id) => store.byId.get(id),
    resolveBlob, isCached: (id) => idb.hasCached(id), artworkUrl, getArtwork: (t) => art.mediaArtwork(t),
    onPlay: (id, listened) => { const t = store.byId.get(id); if (t && markUpmasterPlayedIfMatchesTrack(t)) A.onUpmasterChanged({ sync: true }); return store.mutate((s) => C.recordEvent(s, { trackId: id, deviceId: store.deviceId, type: 'play', listenSec: listened })).id; },
    onSessionListen: (eventId, sec) => { if (store.mutate((s) => C.updateEventListen(s, eventId, sec), { sync: false })) store.emit('dirty'); },
    onSkip: (id, listened) => store.mutate((s) => C.recordEvent(s, { trackId: id, deviceId: store.deviceId, type: 'skip', listenSec: listened })),
    onListen: (id, sec) => store.mutate((s) => C.addListen(s, id, store.deviceId, sec), { sync: false }),
    onDuration: (id, d) => { const t = store.byId.get(id); if (t && !t.durationSec && Number.isFinite(d)) { t.durationSec = Math.round(d); t.durationText = Math.floor(d / 60) + ':' + String(Math.round(d % 60)).padStart(2, '0'); } },
    protect: (ids) => idb.protectLru(ids),
    onError: (msg, e) => { if (e && e.name === 'AuthRequiredError') { renderBanner(); toast('Reconnect Google Drive to stream songs that aren’t downloaded', { action: 'Reconnect', onAction: () => A.connect(), timeout: 5000 }); } else toast(msg, { kind: 'err' }); },
  });
  mountPlayer(ctx);
  renderView();
  if (!DEMO && adapter.hydrateProxySession) { try { await adapter.hydrateProxySession(); } catch {} }
  if (!DEMO && adapter.isConfigured() && !adapter.hasValidToken() && adapter.consented && adapter.consented()) adapter.authRestoring = true;
  renderBanner();
  ctx.buglog = isAdminSession(ctx.session) ? mountBuglog({ ctx, adapter, version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '', demo: DEMO }) : null;
  if (ctx.buglog && ctx.buglog.store) {
    ctx.buglog.store.addEventListener('change', () => A.onUpmasterChanged({ sync: false }));
  }

  store.on('library', () => { ctx.view && ctx.view.onLibrary && ctx.view.onLibrary(); recomputeStaleSoon(); });
  // Drive says some MP3s changed in place (new cover or new audio, same file id): forget their cached cover and auto-cached copy, read the new cover
  store.on('driveinfo', () => { const ids = art.changedIds(store.driveInfo); if (ids.length) { idb.deleteLru(ids).catch(() => {}); art.invalidate(ids); thumbs.recheck(ids); } else thumbs.schedule(3000); recomputeStaleSoon(); if (ctx.ui.library.sort === 'uploaded' && ctx.view && ctx.view.update) ctx.view.update(); else if (ctx.view && ctx.view.refreshRows) ctx.view.refreshRows(); });
  window.addEventListener('online', () => { A.ensureDrive().then((ok) => { if (ok) sync.fullSync().catch(() => {}); }); });
  let stT; store.on('state', () => { clearTimeout(stT); stT = setTimeout(() => ctx.view && ctx.view.onState && ctx.view.onState(), 30); });
  store.on('offline', () => ctx.view && ctx.view.onOffline && ctx.view.onOffline());
  store.on('dirty', () => sync.schedulePush(DEMO ? 800 : 4000));
  sync.addEventListener('status', () => ctx.view && ctx.view.onSync && ctx.view.onSync());
  downloads.addEventListener('progress', () => ctx.view && ctx.view.onDownloads && ctx.view.onDownloads());
  adapter.addEventListener('authrequired', renderBanner);
  adapter.addEventListener('authchange', () => { renderBanner(); if (adapter.hasValidToken()) art.rescan(); if (edits.pending() && adapter.hasValidToken()) setTimeout(() => edits.process(), 50); });
  window.addEventListener('online', () => { if (edits.pending()) edits.process().then(editToast); });
  edits.addEventListener('status', () => { ctx.view && ctx.view.onSync && ctx.view.onSync(); if (ctx.engine) ctx.engine.updateMetadata(); if (edits.savedIds && edits.savedIds.length) { thumbs.recheck(edits.savedIds.splice(0)); } });
  thumbs.addEventListener('progress', () => ctx.view && ctx.view.onSync && ctx.view.onSync());
  adapter.addEventListener('authchange', () => { if (adapter.hasValidToken() && thumbs.allowed()) thumbs.schedule(2000); });
  art.observe();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') store.flush();
    else if (!DEMO) A.ensureDrive().then((ok) => { if (ok && Date.now() - (sync.status.lastSyncAt || 0) > 5 * 60000) sync.fullSync().catch(() => {}); }); // pick up a regenerated library index / replaced files
  });

  if (setupImported) toast('Setup imported — tap Reconnect to sign in');
  if (pairImported) toast('This device will stay signed in to Google Drive');
  adapter.preload();
  const startDrive = async () => {
    if (!DEMO && adapter.restoreSession) {
      adapter.authRestoring = !adapter.hasValidToken();
      renderBanner();
      try { await adapter.restoreSession(); } catch {}
      adapter.authRestoring = false;
      renderBanner();
    }
    if (adapter.hasValidToken()) sync.fullSync().then(() => edits.pending() && edits.process()).catch((e) => { if (e.name !== 'AuthRequiredError') toast(e.message, { kind: 'err' }); });
  };
  startDrive();

  // Live library refresh: while the app is open, online and signed in, check library-extra.json about
  // once a minute (only its md5/modifiedTime unless it changed), so new Suno songs show up as they land.
  if (!DEMO) setInterval(() => {
    if (document.visibilityState !== 'visible' || navigator.onLine === false || sync.busy) return;
    A.ensureDrive().then((ok) => { if (ok) { sync.refreshExtraIfChanged().catch(() => {}); if (hasWorkingUpmasterJobs() && ctx.buglog && ctx.buglog.sync) ctx.buglog.sync().catch(() => {}); } });
  }, 60000);
  ctx.art = art; ctx.thumbs = thumbs;
  if (adapter.hasValidToken() && thumbs.allowed()) thumbs.schedule(4000);
  ctx.updates = mountUpdates();
  if (DEMO) window.__dmp = ctx; // debugging + tests: demo mode only, never with a real Drive library
  document.documentElement.dataset.ready = '1';
}

boot();

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {}));
}
