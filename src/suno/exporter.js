// Suno exporter control plane: the Surface writes exporter-status.json into the same Drive folder as
// library-extra.json, and MusicMan writes exporter-command.json back. No localhost, no CORS.
import { escapeHtml } from '../utils/normalize.js';
import { icon } from '../ui/icons.js';

export const STATUS_NAME = 'exporter-status.json';
export const COMMAND_NAME = 'exporter-command.json';
export const POLL_MS = 10000;
export const ACK_POLL_MS = 2500;
export const ACK_WAIT_MS = 20000;
export const STALE_MS = 90000;
export const LOG_TAIL_MAX = 20;
export const CONNECT_COPY = 'Connect Google Drive to see Suno Exporter progress';
export const WAITING_COPY = 'Waiting for the Surface to send progress…';
export const CHECKING_COPY = 'Checking Google Drive for Suno Exporter progress…';

const STATES = new Set(['running', 'paused', 'stopping', 'stopped', 'needs_login']);
const STATE_LABEL = { running: 'Running', paused: 'Paused', stopping: 'Stopping', stopped: 'Stopped', needs_login: 'Needs Login', offline: 'Offline' };
const STATE_TONE = { running: 'ok', paused: 'warn', stopping: 'warn', stopped: 'idle', needs_login: 'bad', offline: 'idle' };
const ACTION_PENDING = { pause: 'Sending pause…', resume: 'Sending resume…', start: 'Sending start…', stop: 'Sending stop…', restart: 'Sending restart…', retry_failed: 'Retrying failed…', scan_new: 'Scanning Suno…', full_rescan: 'Starting rescan…', send_logs: 'Sending logs…' };
const ACTION_TITLE = {
  pause: 'Pause exporting new songs',
  resume: 'Continue exporting songs',
  start: 'Start exporting songs',
  stop: 'Stop exporting',
  restart: 'Restart the exporter from untouched songs',
  retry_failed: 'Re-queue failed songs into the current run',
  scan_new: 'Check Suno for newly generated songs',
  full_rescan: 'Re-scan your entire Suno library',
  send_logs: 'Send the latest exporter log to MusicManager',
};
export const SEND_LOGS_PENDING = 'Sending logs…';
export const LOGS_SENT_COPY = 'Logs sent to MusicManager';
export const LOGS_ERROR_COPY = 'Could not send logs to MusicManager';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v) => (typeof v === 'string' ? v : v == null ? '' : String(v));

export function normalizeStatus(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  let state = STATES.has(s.state) ? s.state : '';
  if (!state) {
    if (s.stopping) state = 'stopping';
    else if (s.paused) state = 'paused';
    else if (s.running) state = 'running';
    else state = 'stopped';
  }
  const counts = s.counts && typeof s.counts === 'object' ? s.counts : {};
  const current = s.currentSong && typeof s.currentSong === 'object' ? s.currentSong : null;
  const last = s.lastSynced && typeof s.lastSynced === 'object' ? s.lastSynced : null;
  const ack = s.lastCommandAck && typeof s.lastCommandAck === 'object' ? s.lastCommandAck : null;
  return {
    updatedAt: str(s.updatedAt),
    host: str(s.host) || 'UserSurface',
    state,
    running: !!s.running || state === 'running',
    paused: !!s.paused || state === 'paused',
    stopping: !!s.stopping || state === 'stopping',
    pid: num(s.pid),
    uptimeSec: num(s.uptimeSec),
    keepAwake: !!s.keepAwake,
    downloadsRemaining: num(s.downloadsRemaining),
    currentSong: current && (current.title || current.id) ? { title: str(current.title), id: str(current.id), phase: str(current.phase) } : null,
    counts: {
      done: num(counts.done) ?? 0,
      total: num(counts.total) ?? 0,
      remaining: num(counts.remaining) ?? 0,
      failed: num(counts.failed) ?? 0,
      percent: num(counts.percent),
    },
    ratePerHour: num(s.ratePerHour),
    currentRatePerHour: num(s.currentRatePerHour),
    avgActiveRatePerHour: num(s.avgActiveRatePerHour),
    activeMinutes: num(s.activeMinutes),
    etaHours: num(s.etaHours),
    lastSynced: last && (last.title || last.time) ? { title: str(last.title), time: str(last.time) } : null,
    recentSynced: Array.isArray(s.recentSynced) ? s.recentSynced : [],
    recentFailed: Array.isArray(s.recentFailed) ? s.recentFailed.filter((x) => x && typeof x === 'object') : [],
    logTail: Array.isArray(s.logTail) ? s.logTail.map(str) : [],
    lastCommandAck: ack && ack.id ? { id: str(ack.id), action: str(ack.action), status: str(ack.status), message: str(ack.message), handledAt: str(ack.handledAt) } : null,
    lastLogsSentAt: str(s.lastLogsSentAt),
    lastLogsStatus: normalizeLogsStatus(s.lastLogsStatus),
  };
}

function normalizeLogsStatus(raw) {
  if (raw == null || raw === '') return '';
  if (typeof raw === 'object') {
    return {
      status: str(raw.status || raw.state || raw.result),
      message: str(raw.message || raw.error),
      error: !!raw.error || /error|fail/i.test(str(raw.status || raw.state || raw.result)),
    };
  }
  return str(raw);
}

export function stateLabel(state) { return STATE_LABEL[state] || 'Stopped'; }
export function stateTone(state) { return STATE_TONE[state] || 'idle'; }

export function downloadsRemainingLabel(n) {
  if (n == null || !Number.isFinite(n)) return '';
  return Math.max(0, Math.round(n)) + ' left';
}

export function formatEta(hours) {
  if (hours == null || !Number.isFinite(hours) || hours < 0) return '';
  if (hours === 0) return 'done';
  const totalMin = Math.max(1, Math.round(hours * 60));
  const d = Math.floor(totalMin / (24 * 60));
  const h = Math.floor((totalMin % (24 * 60)) / 60);
  const m = totalMin % 60;
  if (d) return d + 'd ' + h + 'h';
  if (h) return h + 'h ' + (m ? m + 'm' : '0m');
  return m + 'm';
}

export function formatRate(rate) {
  if (rate == null || !Number.isFinite(rate)) return '';
  const n = Math.round(rate * 10) / 10;
  return (Number.isInteger(n) ? String(n) : n.toFixed(1)) + '/hr';
}

export function formatActiveRates(status) {
  const s = status || {};
  const live = formatRate(s.currentRatePerHour);
  const avg = formatRate(s.avgActiveRatePerHour);
  if (live && avg) return 'Live: ' + live + ' · Avg: ' + avg + ' (active time)';
  if (live) return 'Live: ' + live;
  if (avg) return 'Avg: ' + avg + ' (active time)';
  return formatRate(s.ratePerHour);
}

export function activeRateTitle(status) {
  const n = status && status.activeMinutes;
  if (n == null || !Number.isFinite(n) || n < 0) return '';
  const m = Math.round(n);
  return m + (m === 1 ? ' minute' : ' minutes') + ' of active exporting counted';
}

export function progressPercent(counts) {
  if (!counts) return 0;
  if (counts.percent != null && Number.isFinite(counts.percent)) return Math.max(0, Math.min(100, counts.percent));
  if (!counts.total) return 0;
  return Math.max(0, Math.min(100, (counts.done / counts.total) * 100));
}

export function relativeAgo(iso, now = Date.now()) {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + 'm ago';
  if (s < 86400) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

export function heartbeatAgeMs(status, now = Date.now()) {
  const t = Date.parse(status && status.updatedAt);
  return Number.isFinite(t) ? Math.max(0, now - t) : Infinity;
}

export function isHeartbeatStale(status, now = Date.now()) {
  return heartbeatAgeMs(status, now) > STALE_MS;
}

export function offlineCopy(status, now = Date.now()) {
  const host = (status && status.host) || 'UserSurface';
  const ago = relativeAgo(status && status.updatedAt, now) || 'a while ago';
  return 'Offline. Last update ' + ago + ' from ' + host;
}

export function displayState(status, now = Date.now()) {
  if (!status) return '';
  return isHeartbeatStale(status, now) ? 'offline' : status.state;
}

export function failedCount(status) {
  const s = status || {};
  const c = (s.counts && s.counts.failed) || 0;
  const r = (s.recentFailed && s.recentFailed.length) || 0;
  return Math.max(c, r);
}

export function primaryControl(status) {
  const s = status || {};
  const state = s.state;
  if (state === 'running') return { action: 'pause', label: 'Pause', disabled: false };
  if (state === 'paused') return { action: 'resume', label: 'Resume', disabled: false };
  if (state === 'stopping') return { action: 'start', label: 'Stopping…', disabled: true };
  const remaining = s.counts && typeof s.counts.remaining === 'number' ? s.counts.remaining : null;
  if (remaining === 0) return { action: 'scan_new', label: 'Scan New', disabled: false };
  return { action: 'start', label: 'Start', disabled: false };
}

export function visibleActions(status) {
  const s = status || {};
  const primary = primaryControl(s);
  const out = [];
  if (primary) out.push({ action: primary.action, label: primary.label, kind: 'primary', disabled: primary.disabled });
  if (s.state === 'running' || s.state === 'paused') {
    out.push({ action: 'stop', label: 'Stop', kind: 'tonal' });
  } else if (primary && primary.action === 'start') {
    out.push({ action: 'scan_new', label: 'Scan New', kind: 'tonal' });
  }
  return out;
}

export function overflowActions(status) {
  const s = status || {};
  const failed = failedCount(s);
  const stopping = s.state === 'stopping';
  const out = [];
  if (!stopping) {
    out.push({ action: 'restart', label: 'Restart', note: 'Starts from untouched songs' });
    out.push({ action: 'full_rescan', label: 'Full Library Rescan', note: 'Re-scans all Suno tracks' });
    out.push({ action: 'retry_failed', label: failed > 0 ? 'Retry Failed (' + failed + ')' : 'Retry Failed', disabled: failed === 0 });
  }
  out.push({ action: 'send_logs', label: 'Send Logs', dividerBefore: out.length > 0 });
  return out;
}

function logsStatusToken(raw) {
  if (!raw) return '';
  if (typeof raw === 'object') return str(raw.status || raw.message).toLowerCase();
  return str(raw).trim().toLowerCase();
}

export function logsStatusFailed(raw) {
  if (raw == null || raw === '') return false;
  if (typeof raw === 'object') {
    if (raw.error) return true;
    const token = logsStatusToken(raw);
    return !!(token && /error|fail|could not|unable/.test(token) && !/^(ok|sent|success|done)/.test(token));
  }
  const token = logsStatusToken(raw);
  if (!token || /^(ok|sent|success|done|complete|completed)$/.test(token)) return false;
  return /error|fail|could not|unable/.test(token);
}

export function logsStatusCopy(status, now = Date.now()) {
  const s = status && status.lastLogsSentAt !== undefined ? status : normalizeStatus(status);
  if (logsStatusFailed(s.lastLogsStatus)) return LOGS_ERROR_COPY;
  if (!s.lastLogsSentAt) return '';
  const ago = relativeAgo(s.lastLogsSentAt, now);
  return LOGS_SENT_COPY + (ago ? ' · ' + ago : '');
}

export function sendLogsConfirmed(status, { pendingId, pendingAt, previousSentAt, previousStatus } = {}) {
  if (!status) return false;
  const ack = status.lastCommandAck;
  if (pendingId && ack && ack.id === pendingId && (!ack.action || ack.action === 'send_logs')) return true;
  const sentAt = status.lastLogsSentAt || '';
  if (sentAt && sentAt !== (previousSentAt || '')) {
    const t = Date.parse(sentAt);
    const start = Date.parse(pendingAt || '');
    if (!Number.isFinite(start) || (Number.isFinite(t) && t + 2000 >= start)) return true;
  }
  const nextStatus = status.lastLogsStatus;
  if (nextStatus && JSON.stringify(nextStatus) !== JSON.stringify(previousStatus || '')) return true;
  return false;
}

export function commandResultMessage(ack, status, now = Date.now()) {
  if (ack && ack.action === 'send_logs') {
    if (ack.status && /error|fail/i.test(ack.status)) return LOGS_ERROR_COPY;
    if (logsStatusFailed(status && status.lastLogsStatus)) return LOGS_ERROR_COPY;
    return logsStatusCopy(status, now) || LOGS_SENT_COPY;
  }
  return (ack && ack.message) || 'Done';
}

export function pendingLabel(action, host) {
  if (action === 'wait') return 'Waiting for ' + (host || 'the Surface') + ' to respond…';
  return ACTION_PENDING[action] || 'Sending request…';
}

export function makeCommand(action, now = Date.now()) {
  return { id: 'cmd-' + now, action, requestedAt: new Date(now).toISOString(), source: 'musicman-settings' };
}

export function driveReady(adapter) {
  return !!(adapter && adapter.isConfigured && adapter.isConfigured() && adapter.hasValidToken && adapter.hasValidToken());
}

export async function readExporterHeartbeat(adapter) {
  if (!driveReady(adapter)) return { kind: 'disconnected' };
  if (adapter.ensureAuth) await adapter.ensureAuth();
  if (!driveReady(adapter)) return { kind: 'disconnected' };
  if (!adapter.getExporterStatusMeta || !adapter.readExporterStatus) return { kind: 'missing' };
  const meta = await adapter.getExporterStatusMeta();
  if (!meta) return { kind: 'missing' };
  const raw = await adapter.readExporterStatus(meta.id);
  return { kind: 'ok', status: normalizeStatus(raw), meta };
}

export async function writeExporterCommand(adapter, action, now = Date.now()) {
  if (!driveReady(adapter)) throw new Error(CONNECT_COPY);
  if (adapter.ensureAuth) await adapter.ensureAuth();
  const cmd = makeCommand(action, now);
  const meta = adapter.getExporterCommandMeta ? await adapter.getExporterCommandMeta() : null;
  if (!adapter.writeExporterCommand) throw new Error('This Google Drive connection cannot control the exporter');
  await adapter.writeExporterCommand(cmd, meta && meta.id);
  return cmd;
}

export function createExporterPoller({
  read,
  onResult,
  intervalMs = POLL_MS,
} = {}) {
  let timer = null;
  let inflight = false;
  let stopped = true;
  let every = intervalMs;

  async function poll() {
    if (stopped || inflight) return false;
    inflight = true;
    try {
      const result = await read();
      if (!stopped) onResult && onResult(result);
      return true;
    } catch (err) {
      if (!stopped) onResult && onResult({ kind: 'error', error: err });
      return false;
    } finally {
      inflight = false;
    }
  }

  function arm() {
    if (timer) clearInterval(timer);
    timer = setInterval(poll, every);
  }

  function start() {
    if (!stopped) return;
    stopped = false;
    poll();
    arm();
  }

  function stop() {
    stopped = true;
    if (timer) { clearInterval(timer); timer = null; }
  }

  function setIntervalMs(ms) {
    every = ms;
    if (!stopped) arm();
  }

  return {
    start,
    stop,
    poll,
    setIntervalMs,
    isPolling: () => !stopped,
    intervalMs: () => every,
  };
}

function pill(text, tone, testid) {
  return '<span class="sx-pill ' + tone + '" data-testid="' + testid + '">' + escapeHtml(text) + '</span>';
}

function btn(action, label, kind, { disabled = false, pending = false, note = '' } = {}) {
  const cls = 'btn ' + (kind || 'tonal') + ' sm';
  const title = action === 'retry_failed' && disabled && !pending
    ? 'No failed songs to retry'
    : (ACTION_TITLE[action] || '');
  const el = '<button type="button" class="' + cls + '" data-suno="' + action + '" data-testid="suno-' + action + '"' +
    (title ? ' title="' + escapeHtml(title) + '"' : '') +
    (disabled || pending ? ' disabled' : '') + (pending ? ' aria-busy="true"' : '') + '>' +
    escapeHtml(pending ? pendingLabel(action) : label) + '</button>';
  if (!note) return el;
  return '<span class="sx-btn-stack">' + el + '<span class="sx-btn-note" data-testid="suno-' + action + '-note">' + escapeHtml(note) + '</span></span>';
}

function refreshBtn() {
  return '<button type="button" class="btn tonal sm" data-suno="refresh" data-testid="suno-refresh" title="Check for the latest status">Status Check</button>';
}

function headerRefreshBtn(updatedAgo) {
  const label = updatedAgo ? 'Updated ' + updatedAgo : '';
  return '<div class="sx-head-right">' +
    (label ? '<span class="muted small sx-updated" data-testid="suno-updated">' + escapeHtml(label) + '</span>' : '') +
    '<button type="button" class="sx-refresh" data-suno="refresh" data-testid="suno-refresh" title="Status Check" aria-label="Status Check">' + icon('sync', 15) + '</button>' +
    '</div>';
}

function menuItem(item, { busy = false, pending = '', sendingLogs = false } = {}) {
  const isPending = pending === item.action || (item.action === 'send_logs' && sendingLogs);
  const disabled = !!item.disabled || busy || isPending;
  const title = item.action === 'retry_failed' && item.disabled && !isPending
    ? 'No failed songs to retry'
    : (ACTION_TITLE[item.action] || '');
  const sep = item.dividerBefore ? '<hr class="sx-menu-sep">' : '';
  return sep +
    '<button type="button" class="sx-menu-item" role="menuitem" data-suno="' + item.action + '" data-testid="suno-' + item.action + '"' +
    (title ? ' title="' + escapeHtml(title) + '"' : '') +
    (disabled ? ' disabled' : '') + (isPending ? ' aria-busy="true"' : '') + '>' +
    '<span class="sx-menu-label">' + escapeHtml(isPending ? pendingLabel(item.action) : item.label) + '</span>' +
    (item.note ? '<span class="sx-menu-note" data-testid="suno-' + item.action + '-note">' + escapeHtml(item.note) + '</span>' : '') +
    '</button>';
}

export function renderExporterChecking() {
  return '<h2 class="sec-h">' + icon('download', 18) + 'Suno Exporter</h2>' +
    '<p class="muted small" data-testid="suno-checking">' + escapeHtml(CHECKING_COPY) + '</p>';
}

export function renderExporterDisconnected() {
  return '<h2 class="sec-h">' + icon('download', 18) + 'Suno Exporter</h2>' +
    '<p class="muted small" data-testid="suno-disconnected">' + escapeHtml(CONNECT_COPY) + '</p>';
}

export function renderExporterWaiting() {
  return '<h2 class="sec-h">' + icon('download', 18) + 'Suno Exporter</h2>' +
    '<p class="muted small" data-testid="suno-waiting">' + escapeHtml(WAITING_COPY) + '</p>' +
    '<div class="row-btns">' + refreshBtn() + '</div>';
}

export function renderExporterConnected(status, ui = {}) {
  const now = ui.now || Date.now();
  const s = normalizeStatus(status);
  const stale = isHeartbeatStale(s, now);
  const shown = stale ? 'offline' : s.state;
  const pending = ui.pending || '';
  const pct = progressPercent(s.counts);
  const remain = downloadsRemainingLabel(s.downloadsRemaining);
  const eta = formatEta(s.etaHours);
  const rate = formatActiveRates(s);
  const rateTitle = activeRateTitle(s);
  const live = shown === 'running';
  const current = s.currentSong
    ? escapeHtml(s.currentSong.title || s.currentSong.id) + (s.currentSong.phase ? ' <span class="muted">· ' + escapeHtml(s.currentSong.phase) + '</span>' : '')
    : '<span class="muted">None</span>';
  const lastWhen = s.lastSynced && s.lastSynced.time ? relativeAgo(s.lastSynced.time, now) : '';
  const last = s.lastSynced
    ? escapeHtml(s.lastSynced.title || 'Song') + (lastWhen ? ' <span class="muted">· ' + escapeHtml(lastWhen) + '</span>' : '')
    : '<span class="muted">None yet</span>';
  const busy = !!pending;
  const sendingLogs = ui.pendingAction === 'send_logs' && (busy || ui.awaitingAck);
  const actions = visibleActions(s).map((a) => btn(a.action, a.label, a.kind, {
    disabled: a.disabled || busy,
    pending: pending === a.action,
    note: a.note || '',
  })).join('');
  const menuItems = overflowActions(s).map((item) => menuItem(item, { busy, pending, sendingLogs })).join('');
  const controlsMenu = '<details class="sx-menu" data-testid="suno-controls-menu">' +
    '<summary class="btn tonal sm sx-menu-btn" data-testid="suno-controls-btn">Controls ' + icon('chevronDown', 14) + '</summary>' +
    '<div class="sx-menu-sheet" role="menu" aria-label="Exporter controls">' + menuItems + '</div>' +
    '</details>';
  const failTotal = failedCount(s);
  const failedBanner = failTotal > 0
    ? '<div class="sx-alert" data-testid="suno-failed-banner">' +
        '<span>' + failTotal + (failTotal === 1 ? ' song failed' : ' songs failed') + '</span>' +
        btn('retry_failed', 'Retry Failed', 'tonal', { disabled: busy, pending: pending === 'retry_failed' }) +
      '</div>'
    : '';
  const updatedAgo = relativeAgo(s.updatedAt, now);
  const logs = s.logTail.slice(-LOG_TAIL_MAX);
  const failed = s.recentFailed;
  const logOpen = ui.logOpen ? ' open' : '';
  const failOpen = ui.failedOpen ? ' open' : '';
  const waitNote = sendingLogs ? SEND_LOGS_PENDING : (pending === 'wait' || (pending && ui.awaitingAck) ? pendingLabel('wait', s.host) : '');
  const logsNote = sendingLogs ? '' : logsStatusCopy(s, now);
  const feedbackText = ui.message || waitNote || logsNote;
  const feedback = feedbackText
    ? '<p class="muted small" data-testid="suno-feedback">' + escapeHtml(feedbackText) + '</p>'
    : '';
  const offline = stale ? '<p class="muted small" data-testid="suno-offline">' + escapeHtml(offlineCopy(s, now)) + '</p>' : '';
  return '<div class="sx-head">' +
      '<h2 class="sec-h">' + icon('download', 18) + 'Suno Exporter</h2>' +
      headerRefreshBtn(updatedAgo) +
    '</div>' +
    '<div class="sx-pills" data-testid="suno-pills">' +
      pill(stateLabel(shown), stateTone(shown), 'suno-state') +
      (remain ? pill(remain, 'idle', 'suno-remaining') : '') +
    '</div>' +
    offline +
    '<div class="progress' + (live ? ' live' : '') + '" data-testid="suno-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct.toFixed(1) + '" aria-label="Export progress"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
    '<p class="muted small" data-testid="suno-counts"' + (rateTitle ? ' title="' + escapeHtml(rateTitle) + '"' : '') + '>' +
      s.counts.done + ' / ' + s.counts.total +
      ' · ' + pct.toFixed(1) + '%' +
      ' · ' + s.counts.remaining + ' remaining' +
      (s.counts.failed ? ' · ' + s.counts.failed + ' failed' : '') +
      (rate ? ' · ' + rate : '') +
      (eta ? ' · ETA ' + eta : '') +
    '</p>' +
    '<dl class="sx-meta">' +
      '<div><dt>Current song</dt><dd data-testid="suno-current">' + current + '</dd></div>' +
      '<div><dt>Last synced</dt><dd data-testid="suno-last">' + last + '</dd></div>' +
    '</dl>' +
    failedBanner +
    feedback +
    '<div class="row-btns sx-actions" data-testid="suno-actions">' + actions + controlsMenu + '</div>' +
    (logs.length ? '<details class="sx-fold" data-testid="suno-log"' + logOpen + '><summary>Recent activity</summary><pre class="sx-log" data-testid="suno-log-body">' + escapeHtml(logs.join('\n')) + '</pre></details>' : '') +
    (failed.length ? '<details class="sx-fold" data-testid="suno-failed"' + failOpen + '><summary>Failed (' + failed.length + ')</summary><ul class="sx-failed" data-testid="suno-failed-list">' +
      failed.map((f) => '<li><b>' + escapeHtml(str(f.title) || str(f.id) || 'Song') + '</b><span class="muted small">' + escapeHtml(str(f.error) || 'Failed') + '</span></li>').join('') +
      '</ul></details>' : '');
}

export function renderExporterPanel(ui) {
  if (!ui || ui.kind == null) return renderExporterChecking();
  if (ui.kind === 'disconnected') return renderExporterDisconnected();
  if (ui.kind === 'missing') return renderExporterWaiting();
  if (ui.kind === 'error') {
    return '<h2 class="sec-h">' + icon('download', 18) + 'Suno Exporter</h2>' +
      '<p class="muted small" data-testid="suno-error">' + escapeHtml((ui.error && ui.error.message) || 'Could not read Suno Exporter progress from Google Drive') + '</p>' +
      '<div class="row-btns">' + refreshBtn() + '</div>';
  }
  if (!ui.status) return renderExporterWaiting();
  return renderExporterConnected(ui.status, ui);
}
