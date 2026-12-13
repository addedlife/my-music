// Version label, "new version" pill and "What's new" sheet (the Shamash pattern, in this app's own look).
// - Pill: top-centre, never blocks the app; one pill that a newer version replaces; Dismiss hides it but the dot on the
//   version label stays until you update.
// - Version label: v1.x.x in the menu foot (desktop/iPad) and top-right (phone). Tap = What's new.
// - What's new: this release's notes, or every release.
import { icon } from './icons.js';
import { modal, toast } from './components.js';
import { escapeHtml } from '../utils/normalize.js';
import { APP_VERSION, localStamp, releaseLabel, versionLabel } from '../version.js';
import { CHANGELOG, changelogFor } from '../changelog.js';
import { UPDATE_AVAILABLE_EVENT, applyUpdate, checkForUpdate, pendingUpdateInfo, readJustUpdated, recordBootVersion, watchForUpdates, JUST_UPDATED_WINDOW_MS } from '../update/updateWatcher.js';

let pill = null; let dismissedFor = null; let showNotes = false; let applying = false;
let justUpdated = null;
// Call first thing at boot: notes which version ran last (so the first launch after an update says "Updated").
export function initUpdates() { recordBootVersion(); justUpdated = readJustUpdated(); }

const notesList = (notes) => '<ul class="wn-list">' + notes.map((n) => '<li>' + escapeHtml(n) + '</li>').join('') + '</ul>';

export function versionLabelHtml(testid = 'version-label', cls = '') {
  const p = pendingUpdateInfo();
  return '<button class="ver ' + cls + (justUpdated ? ' fresh' : '') + '" data-testid="' + testid + '" data-ver-open title="' + escapeHtml(p ? 'Version ' + p.version + ' is ready — what\'s new' : justUpdated ? 'Just updated to v' + APP_VERSION + ' — what\'s new' : 'MusicMan ' + versionLabel() + ' — what\'s new') + '">' +
    '<span class="ver-dot" data-ver-dot' + (p ? '' : ' hidden') + '></span><span class="ver-n">v' + APP_VERSION + '</span>' + (justUpdated ? '<span class="ver-new">Updated</span>' : '') + '</button>';
}

export async function openWhatsNew() {
  let all = false;
  const body = () => {
    const p = pendingUpdateInfo(); const cur = changelogFor(APP_VERSION);
    let h = '';
    if (p) h += '<div class="wn-update" data-testid="wn-update"><div><b>Version ' + escapeHtml(p.version) + ' is ready</b><span>You have ' + APP_VERSION + (p.buildTime ? ' · released ' + escapeHtml(localStamp(p.buildTime)) : '') + '</span></div><button class="btn primary sm" data-wn-update data-testid="wn-update-btn">Update</button></div>' + (p.notes.length ? '<h4 class="wn-h">Coming in ' + escapeHtml(p.version) + '</h4>' + notesList(p.notes) : '');
    if (all) h += CHANGELOG.map((e) => '<h4 class="wn-h">v' + escapeHtml(e.version) + (e.version === APP_VERSION ? ' <span class="wn-tag">you have this</span>' : '') + '</h4>' + notesList(e.notes)).join('');
    else h += '<h4 class="wn-h">v' + APP_VERSION + ' · this version</h4>' + (cur ? notesList(cur.notes) : '<p class="muted">No notes were recorded for this release.</p>');
    h += '<div class="wn-foot"><span>' + (all ? CHANGELOG.length + ' releases · newest first' : 'Version ' + APP_VERSION + (releaseLabel() ? ' · Released ' + escapeHtml(releaseLabel()) : '')) + '</span><span class="wn-links"><button class="linkbtn" data-wn-check data-testid="wn-check">Check for updates</button><button class="linkbtn" data-wn-toggle data-testid="wn-toggle">' + (all ? 'This release' : 'All releases') + '</button></span></div>';
    return h;
  };
  await modal({ title: "What's new", testid: 'whatsnew', wide: true, body: '<div class="wn" data-wn>' + body() + '</div>', actions: [{ id: 'close', label: 'Close', primary: true }],
    onMount: (wrap, close) => {
      const host = wrap.querySelector('[data-wn]');
      const redraw = () => { host.innerHTML = body(); };
      host.addEventListener('click', async (e) => {
        if (e.target.closest('[data-wn-toggle]')) { all = !all; redraw(); }
        else if (e.target.closest('[data-wn-update]')) { e.target.closest('button').textContent = 'Updating…'; applyUpdate(); }
        else if (e.target.closest('[data-wn-check]')) {
          const b = e.target.closest('button'); b.textContent = 'Checking…';
          const r = await checkForUpdate({ force: true });
          if (!r) toast("Couldn't check right now", { kind: 'err' }); else if (r.kind === 'none') toast("You're on the latest version (" + APP_VERSION + ')');
          redraw();
        }
      });
      window.addEventListener(UPDATE_AVAILABLE_EVENT, redraw, { once: true });
    } });
}

function refreshLabels() {
  const p = pendingUpdateInfo();
  document.querySelectorAll('[data-ver-dot]').forEach((d) => { d.hidden = !p; });
  document.querySelectorAll('.ver').forEach((b) => { b.classList.toggle('has-update', !!p); });
}

function renderPill() {
  const p = pendingUpdateInfo();
  if (!p || dismissedFor === p.version) { if (pill) { pill.remove(); pill = null; } return; }
  if (!pill) {
    pill = document.createElement('div'); pill.className = 'upd'; pill.setAttribute('role', 'status'); pill.setAttribute('aria-live', 'polite'); pill.dataset.testid = 'update-pill';
    pill.addEventListener('click', (e) => {
      if (e.target.closest('[data-upd-notes]')) { showNotes = !showNotes; renderPill(); }
      else if (e.target.closest('[data-upd-go]')) { applying = true; renderPill(); applyUpdate(); }
      else if (e.target.closest('[data-upd-x]')) { dismissedFor = pendingUpdateInfo().version; renderPill(); }
    });
    document.body.appendChild(pill);
  }
  pill.classList.toggle('open', showNotes && p.notes.length > 0);
  pill.innerHTML = '<div class="upd-row"><span class="upd-ic">' + icon('sync', 18) + '</span><span class="upd-t">Version <b>' + escapeHtml(p.version) + '</b> is ready<span class="upd-sub"> · you have ' + APP_VERSION + '</span></span>' +
    (p.notes.length ? '<button class="upd-link" data-upd-notes data-testid="update-notes-btn" aria-expanded="' + (showNotes ? 'true' : 'false') + '">What\'s new</button>' : '') +
    '<button class="btn primary sm" data-upd-go data-testid="update-now"' + (applying ? ' disabled' : '') + '>' + (applying ? 'Updating…' : 'Update') + '</button>' +
    '<button class="ic upd-x" data-upd-x data-testid="update-dismiss" aria-label="Not now" title="Not now — the app keeps working; the dot by the version stays">' + icon('x', 16) + '</button></div>' +
    (showNotes && p.notes.length ? '<div class="upd-notes" data-testid="update-notes">' + notesList(p.notes) + '</div>' : '');
}

// Wires the whole feature. Returns a small API (also exposed to tests in demo mode).
export function mountUpdates() {
  document.addEventListener('click', (e) => { if (e.target.closest('[data-ver-open]')) openWhatsNew(); });
  window.addEventListener(UPDATE_AVAILABLE_EVENT, () => { showNotes = false; renderPill(); refreshLabels(); });
  if (justUpdated) setTimeout(() => { justUpdated = null; document.querySelectorAll('.ver.fresh').forEach((b) => { b.classList.remove('fresh'); b.querySelector('.ver-new')?.remove(); }); }, Math.max(0, JUST_UPDATED_WINDOW_MS - (Date.now() - justUpdated.at)));
  renderPill(); refreshLabels();
  watchForUpdates();
  return { check: (o) => checkForUpdate(o), openWhatsNew };
}
