// Upmaster this song AI: two-step modal flow + MusicManager webhook settings modal.
import { modal, toast } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { escapeHtml } from '../utils/normalize.js';
import {
  DEFAULT_MM_ACCOUNT_NAME,
  DEFAULT_MM_WEBHOOK_URL,
  UPMASTER_OPTIONS,
  activeMusicManagerAccountName,
  buildUpmasterPayload,
  getMusicManagerHook,
  getMusicManagerHookRecord,
  maskKey,
  newMusicManagerHookId,
  saveMusicManagerHookRecord,
  sendUpmasterWebhook,
  upmasterReasonWords,
  validHookUrl,
} from './hook.js';
import {
  getUpmasterJobs,
  getUpmasterJobForTrack,
  upmasterVisualState,
  markUpmasterWorking,
  markUpmasterPlayed,
  findUploadedUpmasterTrack,
} from './status.js';

export async function openMusicManagerHookSettings({
  onSaved,
  sync,
  storage = globalThis.localStorage,
  sendImpl = sendUpmasterWebhook,
} = {}) {
  const rec = getMusicManagerHookRecord(storage) || { hooks: [], liveId: '' };
  const keys = new Map(rec.hooks.map((h) => [h.id, h.key]));
  const hooks = rec.hooks.length
    ? rec.hooks
    : [{ id: newMusicManagerHookId([]), name: DEFAULT_MM_ACCOUNT_NAME, url: DEFAULT_MM_WEBHOOK_URL, key: '' }];
  const liveId = rec.hooks.length ? rec.liveId : hooks[0].id;

  const rowHtmlOf = (h, live) =>
    '<div class="hk-row" data-hid="' + escapeHtml(h.id) + '" data-testid="mm-hook-row">' +
      '<div class="hk-top">' +
        '<label class="hk-live"><input type="radio" name="mm-hk-live" value="' + escapeHtml(h.id) + '"' + (live ? ' checked' : '') + ' data-testid="mm-hook-live"><span>Live</span></label>' +
        '<input class="field hk-name" data-f="name" aria-label="Bot account name" placeholder="Bot account name (e.g. MusicManager)" value="' + escapeHtml(h.name) + '" data-testid="mm-hook-name" autocomplete="off">' +
        '<button class="ic" type="button" data-mmhk="remove" aria-label="Remove this account" title="Remove" data-testid="mm-hook-remove">' + icon('trash', 16) + '</button>' +
      '</div>' +
      '<input class="field" data-f="url" aria-label="Webhook URL" placeholder="https://… webhook address" value="' + escapeHtml(h.url) + '" data-testid="mm-hook-url" autocomplete="off" autocapitalize="off" spellcheck="false">' +
      '<input class="field" data-f="key" type="password" aria-label="Webhook key" placeholder="' + (h.key ? maskKey(h.key) + ' (leave blank to keep)' : 'Paste MusicManager webhook key') + '" data-testid="mm-hook-key" autocomplete="off">' +
    '</div>';

  const body =
    '<p class="muted small">Upmaster sends songs to the MusicManager bot account marked Live. Save several accounts and switch which one is live without deleting older entries. Settings sync through your Google Drive sign-in and are never stored in app code.</p>' +
    '<div class="hk-list" data-testid="mm-hook-list">' + hooks.map((h) => rowHtmlOf(h, h.id === liveId)).join('') + '</div>' +
    '<button class="btn ghost sm" type="button" data-mmhk="add" data-testid="mm-hook-add">' + icon('plus', 15) + 'Add another bot account</button>';

  let wrapEl = null;
  const collect = () => [...wrapEl.querySelectorAll('.hk-row')].map((el) => {
    const f = (k) => el.querySelector('[data-f=' + k + ']').value.trim();
    const id = el.dataset.hid;
    return {
      id,
      name: f('name') || DEFAULT_MM_ACCOUNT_NAME,
      url: f('url'),
      key: f('key') || keys.get(id) || '',
      live: el.querySelector('[type=radio]').checked,
    };
  });

  const check = () => {
    const rows = collect().filter((r) => r.url || r.key);
    for (const r of rows) {
      if (!validHookUrl(r.url)) return 'Enter the https:// webhook address for ' + r.name;
      if (!r.key) return 'Paste the webhook key for ' + r.name;
    }
    return '';
  };

  const r = await modal({
    title: 'MusicManager webhook settings',
    testid: 'mm-hook-modal',
    wide: true,
    body,
    onMount: (w) => {
      wrapEl = w;
      w.addEventListener('click', (e) => {
        const t = e.target.closest('[data-mmhk]');
        if (t) {
          e.preventDefault();
          const list = w.querySelector('.hk-list');
          if (t.dataset.mmhk === 'add') {
            const h = {
              id: newMusicManagerHookId([...list.querySelectorAll('.hk-row')].map((x) => ({ id: x.dataset.hid }))),
              name: '',
              url: DEFAULT_MM_WEBHOOK_URL,
              key: '',
            };
            list.insertAdjacentHTML('beforeend', rowHtmlOf(h, false));
            const el = list.lastElementChild;
            el.querySelector('[data-f=name]').focus();
          } else if (t.dataset.mmhk === 'remove') {
            const row = t.closest('.hk-row');
            const wasLive = row.querySelector('[type=radio]').checked;
            row.remove();
            const left = list.querySelectorAll('.hk-row');
            if (wasLive && left[0]) left[0].querySelector('[type=radio]').checked = true;
          }
          return;
        }
        const act = e.target.closest('[data-res=save],[data-res=test]');
        if (act) {
          const bad = check();
          if (bad) {
            e.stopPropagation();
            e.preventDefault();
            toast(bad, { kind: 'err' });
          }
        }
      }, true);
    },
    actions: [
      { id: 'test', label: 'Test live', testid: 'mm-hook-test' },
      { id: 'save', label: 'Save', primary: true, testid: 'mm-hook-save' },
    ],
  });

  if (!r || (r.action !== 'save' && r.action !== 'test')) return false;
  const rows = collect().filter((x) => x.url || x.key);
  const live = rows.find((x) => x.live) || rows[0];
  saveMusicManagerHookRecord(
    { hooks: rows.map(({ id, name, url, key }) => ({ id, name, url, key })), liveId: live ? live.id : '' },
    storage,
  );
  if (typeof sync === 'function') sync();
  if (typeof onSaved === 'function') onSaved();

  if (r.action === 'test') {
    const res = await sendImpl(
      { test: true, action: 'upmaster_test', source: 'my-music', app: 'MusicMan', botAccount: live ? live.name : DEFAULT_MM_ACCOUNT_NAME, sentAt: new Date().toISOString() },
      { hook: getMusicManagerHook(storage) },
    );
    toast(
      res.ok
        ? (res.unconfirmed ? 'Test sent to ' + (live ? live.name : 'MusicManager') : (live ? live.name : 'MusicManager') + ' accepted the test')
        : 'Test failed: ' + upmasterReasonWords(res.reason, res.status),
      { kind: res.ok ? '' : 'err' },
    );
  } else {
    toast('MusicManager webhook settings saved.');
  }
  return true;
}

export function renderUpmasterStep1Body({ track, accountName = DEFAULT_MM_ACCOUNT_NAME, hasLiveHook = false } = {}) {
  const missingBanner = hasLiveHook
    ? ''
    : '<div class="upm-warn" data-testid="upmaster-missing-hook">' +
        '<p class="small">No live MusicManager webhook key is configured yet. Paste your key once to send songs.</p>' +
        '<button class="btn tonal sm" type="button" data-upm="settings" data-testid="upmaster-open-settings">' + icon('settings', 15) + 'MusicManager webhook settings</button>' +
      '</div>';
  return '<div class="upm-song" dir="auto">' + icon('upmaster', 18) + '<span>' + escapeHtml((track && track.title) || 'Untitled') + '</span></div>' +
    '<p class="upm-q" data-testid="upmaster-confirm-text">Do you want to send this song to <b>MusicManager (' + escapeHtml(accountName) + ')</b> to improve the lyrics and sound?</p>' +
    missingBanner;
}

export function renderUpmasterStep2Body({ track } = {}) {
  const optionsHtml = UPMASTER_OPTIONS.map((opt) =>
    '<label class="upm-opt" data-testid="upmaster-opt-' + escapeHtml(opt.id) + '">' +
      '<input type="checkbox" name="upm-opt" value="' + escapeHtml(opt.id) + '"' + (opt.defaultOn ? ' checked' : '') + '>' +
      '<span class="upm-opt-body"><b>' + escapeHtml(opt.label) + '</b>' + (opt.desc ? '<small>' + escapeHtml(opt.desc) + '</small>' : '') + '</span>' +
    '</label>'
  ).join('');
  return '<div class="upm-song" dir="auto">' + icon('upmaster', 18) + '<span>' + escapeHtml((track && track.title) || 'Untitled') + '</span></div>' +
    '<p class="upm-q" data-testid="upmaster-picker-title">What would you like to do?</p>' +
    '<div class="upm-opts" data-testid="upmaster-options">' + optionsHtml + '</div>' +
    '<label class="lbl upm-custom-lbl">Or type anything...' +
      '<textarea class="field upm-custom" rows="3" data-testid="upmaster-custom" placeholder="Any extra instructions for MusicManager (genre, vibe, lyric tweaks, vocal notes)..."></textarea>' +
    '</label>' +
    '<p class="small muted upm-rules">Default: Reverb cleaner + music remaster in Suno v6.1 Wild. Musical genre and rhythm stay the same unless specified. Never any female vocals.</p>' +
    '<div class="upm-status" data-testid="upmaster-status" aria-live="polite"></div>';
}

function openSunoUrl(url) {
  const target = url || 'https://suno.com/me';
  try { window.open(target, '_blank', 'noopener,noreferrer'); } catch {}
}

export async function openUpmasterReadyModal({
  track,
  hit,
  tracks = [],
  byId = null,
  onPlayTrack,
  onStatusChanged,
  storage = globalThis.localStorage,
} = {}) {
  const job = hit && hit.job ? hit.job : {};
  const sunoUrl = job.newSunoUrl || (job.newSunoId ? 'https://suno.com/song/' + job.newSunoId : 'https://suno.com/me');
  const displayTitle = job.newTitle || (track && track.title) || 'New upmastered song';

  const first = await modal({
    title: 'Upmaster ready',
    testid: 'upmaster-ready-modal',
    body: '<p class="upm-sub">' + escapeHtml(displayTitle) + '</p>' +
      '<p class="muted small">Your upmastered version is ready. Jump to the new song or run another pass.</p>',
    actions: [
      { id: 'cancel', label: 'Close', testid: 'upm-ready-close' },
      { id: 'again', label: 'Upmaster again', testid: 'upm-again' },
      { id: 'go', label: 'Go to new song', primary: true, testid: 'upm-go-new' },
    ],
  });

  if (!first || first.action === 'cancel') return { action: 'cancel' };
  if (first.action === 'again') return { action: 'again' };

  // Destination picker: Here / Suno
  await modal({
    title: 'Open new song',
    testid: 'upmaster-dest-modal',
    body: '<p class="upm-sub">' + escapeHtml(displayTitle) + '</p>' +
      '<p class="muted small">Where would you like to open the new song?</p>' +
      '<div class="upm-status" data-upm-dest-status hidden></div>',
    onMount: (w, close) => {
      const statusEl = w.querySelector('[data-upm-dest-status]');
      const hereBtn = w.querySelector('[data-testid="upm-open-here"]');
      const sunoBtn = w.querySelector('[data-testid="upm-open-suno"]');

      if (sunoBtn) {
        sunoBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          markUpmasterPlayed(hit.key, { storage });
          if (onStatusChanged) onStatusChanged({ sync: true });
          openSunoUrl(sunoUrl);
          close({ action: 'suno' });
        }, true);
      }

      if (hereBtn) {
        hereBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopImmediatePropagation();
          const match = findUploadedUpmasterTrack(job, tracks, byId);
          if (match) {
            markUpmasterPlayed(hit.key, { storage });
            if (onStatusChanged) onStatusChanged({ sync: true });
            if (onPlayTrack) onPlayTrack(match.fileId);
            toast('Playing “' + match.title + '”');
            close({ action: 'here' });
          } else {
            statusEl.hidden = false;
            statusEl.className = 'upm-status warn';
            statusEl.innerHTML = 'Not uploaded to MusicMan yet. ' +
              '<a class="upm-suno-link" href="' + escapeHtml(sunoUrl) + '" target="_blank" rel="noopener noreferrer" data-testid="upm-suno-fallback">Open in Suno</a>';
            const link = statusEl.querySelector('[data-testid="upm-suno-fallback"]');
            if (link) {
              link.addEventListener('click', () => {
                markUpmasterPlayed(hit.key, { storage });
                if (onStatusChanged) onStatusChanged({ sync: true });
              });
            }
          }
        }, true);
      }
    },
    actions: [
      { id: 'cancel', label: 'Close', testid: 'upm-dest-close' },
      { id: 'suno', label: 'Suno', testid: 'upm-open-suno' },
      { id: 'here', label: 'Here', primary: true, testid: 'upm-open-here' },
    ],
  });
  return { action: 'opened' };
}

export async function openUpmasterModal({
  track,
  stats = null,
  sync,
  onSettingsSaved,
  tracks = [],
  byId = null,
  onPlayTrack,
  onStatusChanged,
  storage = globalThis.localStorage,
  sendImpl = sendUpmasterWebhook,
} = {}) {
  if (!track) return null;

  const showStep1 = async () => {
    const rec = getMusicManagerHookRecord(storage);
    const liveHook = getMusicManagerHook(storage);
    const accountName = activeMusicManagerAccountName(rec);
    const body = renderUpmasterStep1Body({ track, accountName, hasLiveHook: !!liveHook });

    let openedSettings = false;
    const res = await modal({
      title: 'Upmaster this song AI',
      testid: 'upmaster-confirm-modal',
      body,
      onMount: (w, close) => {
        w.addEventListener('click', (e) => {
          const btn = e.target.closest('[data-upm="settings"]');
          if (!btn) return;
          e.preventDefault();
          openedSettings = true;
          close({ action: 'settings' });
        });
      },
      actions: [
        { id: 'cancel', label: 'Cancel', testid: 'upmaster-cancel' },
        { id: 'yes', label: 'Yes', primary: true, testid: 'upmaster-yes' },
      ],
    });

    if (openedSettings || (res && res.action === 'settings')) {
      await openMusicManagerHookSettings({ sync, onSaved: onSettingsSaved, storage, sendImpl });
      return showStep1();
    }
    if (!res || res.action !== 'yes') return null;
    return showStep2();
  };

  const showStep2 = async () => {
    const rec = getMusicManagerHookRecord(storage);
    const accountName = activeMusicManagerAccountName(rec);
    const body = renderUpmasterStep2Body({ track });

    let result = null;
    let goBack = false;
    let openSettings = false;

    await modal({
      title: 'Upmaster this song AI',
      testid: 'upmaster-picker-modal',
      wide: true,
      body,
      onMount: (w, close) => {
        const statusEl = w.querySelector('[data-testid="upmaster-status"]');
        const submitBtn = w.querySelector('[data-testid="upmaster-submit"]');
        const backBtn = w.querySelector('[data-testid="upmaster-back"]');
        const cancelBtn = w.querySelector('[data-testid="upmaster-cancel-step2"]');
        let busy = false;

        w.addEventListener('click', async (e) => {
          const settingsBtn = e.target.closest('[data-upm="settings"]');
          if (settingsBtn) {
            e.preventDefault();
            openSettings = true;
            close({ action: 'settings' });
            return;
          }
          const back = e.target.closest('[data-res="back"]');
          if (back) {
            e.preventDefault();
            e.stopPropagation();
            if (busy) return;
            goBack = true;
            close({ action: 'back' });
            return;
          }
          const act = e.target.closest('[data-res="submit"]');
          if (!act) return;
          e.preventDefault();
          e.stopPropagation();
          if (busy) return;

          const liveHook = getMusicManagerHook(storage);
          if (!liveHook) {
            statusEl.className = 'upm-status err';
            statusEl.innerHTML = '<span>No live MusicManager webhook key is configured yet.</span> <button class="btn tonal sm" type="button" data-upm="settings" data-testid="upmaster-inline-settings">Open settings</button>';
            return;
          }

          const selectedOptionIds = [...w.querySelectorAll('input[name="upm-opt"]:checked')].map((el) => el.value);
          const customInstructions = w.querySelector('[data-testid="upmaster-custom"]').value;
          const payload = buildUpmasterPayload({
            track,
            stats,
            botAccount: liveHook.name || accountName,
            selectedOptionIds,
            customInstructions,
          });

          busy = true;
          submitBtn.disabled = true;
          if (backBtn) backBtn.disabled = true;
          if (cancelBtn) cancelBtn.disabled = true;
          submitBtn.textContent = 'Sending…';
          statusEl.className = 'upm-status';
          statusEl.textContent = 'Sending to MusicManager (' + (liveHook.name || accountName) + ')…';

          try {
            const res = await sendImpl(payload, { hook: liveHook });
            if (res && res.ok) {
              markUpmasterWorking(track, { storage });
              if (onStatusChanged) onStatusChanged({ sync: true });
              result = { ok: true, payload, res };
              toast('Sent “' + (track.title || 'song') + '” to MusicManager (' + (liveHook.name || accountName) + ')');
              close({ action: 'sent' });
              return;
            }
            const msg = upmasterReasonWords(res && res.reason, res && res.status);
            statusEl.className = 'upm-status err';
            statusEl.textContent = msg;
          } catch (err) {
            statusEl.className = 'upm-status err';
            statusEl.textContent = (err && err.message) || 'Could not send to MusicManager.';
          } finally {
            busy = false;
            submitBtn.disabled = false;
            if (backBtn) backBtn.disabled = false;
            if (cancelBtn) cancelBtn.disabled = false;
            submitBtn.textContent = 'Do it!';
          }
        }, true);
      },
      actions: [
        { id: 'back', label: 'Back', testid: 'upmaster-back' },
        { id: 'cancel', label: 'Cancel', testid: 'upmaster-cancel-step2' },
        { id: 'submit', label: 'Do it!', primary: true, testid: 'upmaster-submit' },
      ],
    });

    if (openSettings) {
      await openMusicManagerHookSettings({ sync, onSaved: onSettingsSaved, storage, sendImpl });
      return showStep2();
    }
    if (goBack) return showStep1();
    return result;
  };

  const state = upmasterVisualState(track, getUpmasterJobs(storage));
  if (state === 'ready' || state === 'ready-played') {
    const hit = getUpmasterJobForTrack(track, getUpmasterJobs(storage));
    if (hit) {
      const picked = await openUpmasterReadyModal({ track, hit, tracks, byId, onPlayTrack, onStatusChanged, storage });
      if (picked && picked.action === 'again') return showStep2();
      return picked;
    }
  }
  return showStep1();
}
