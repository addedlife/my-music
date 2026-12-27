import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  normalizeStatus, downloadsRemainingLabel, formatEta, formatRate, formatActiveRates, activeRateTitle, progressPercent, relativeAgo,
  isHeartbeatStale, offlineCopy, displayState, primaryControl, visibleActions, overflowActions, makeCommand,
  renderExporterConnected, renderExporterWaiting, renderExporterDisconnected, renderExporterPanel,
  createExporterPoller, readExporterHeartbeat, writeExporterCommand, CONNECT_COPY, WAITING_COPY, STALE_MS,
  logsStatusCopy, logsStatusFailed, sendLogsConfirmed, commandResultMessage, pendingLabel, LOGS_SENT_COPY, LOGS_ERROR_COPY, SEND_LOGS_PENDING,
} from '../../src/suno/exporter.js';

const sample = {
  updatedAt: '2026-12-21T04:18:00Z', host: 'UserSurface',
  state: 'running', running: true, paused: false, stopping: false, pid: 12345, uptimeSec: 1200, keepAwake: true,
  downloadsRemaining: 61,
  currentSong: { title: 'Heading West!', id: 'abc', phase: 'rest' },
  counts: { done: 234, total: 2709, remaining: 2475, failed: 2, percent: 8.6 },
  ratePerHour: 28.5, etaHours: 86.8,
  lastSynced: { title: 'Heading West! (2)', time: '2026-12-21T04:12:04Z' },
  recentFailed: [{ title: 'Broken Song', id: 'f1', error: 'timeout' }],
  logTail: Array.from({ length: 25 }, (_, i) => 'line ' + (i + 1)),
  lastCommandAck: { id: 'cmd-1', action: 'pause', status: 'ok', message: 'Paused', handledAt: '2026-12-21T04:17:55Z' },
};

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('suno exporter formatting and heartbeat', () => {
  it('normalizes Drive status JSON, including lastCommandAck', () => {
    const s = normalizeStatus(sample);
    expect(s.state).toBe('running');
    expect(s.host).toBe('UserSurface');
    expect(s.lastCommandAck.id).toBe('cmd-1');
    expect(normalizeStatus({ paused: true }).state).toBe('paused');
  });
  it('treats a heartbeat older than 90 seconds as Offline', () => {
    const now = Date.parse('2026-12-21T04:20:00Z');
    expect(isHeartbeatStale(sample, Date.parse('2026-12-21T04:18:30Z'))).toBe(false);
    expect(isHeartbeatStale(sample, now)).toBe(true);
    expect(displayState(normalizeStatus(sample), now)).toBe('offline');
    expect(offlineCopy(normalizeStatus(sample), now)).toBe('Offline. Last update 2m ago from UserSurface');
    expect(STALE_MS).toBe(90000);
  });
  it('formats remaining downloads, pace and ETA', () => {
    expect(downloadsRemainingLabel(61)).toBe('61 left');
    expect(formatRate(28.5)).toBe('28.5/hr');
    expect(formatActiveRates({ currentRatePerHour: 31, avgActiveRatePerHour: 28 })).toBe('Live: 31/hr · Avg: 28/hr (active time)');
    expect(formatActiveRates({ currentRatePerHour: 31 })).toBe('Live: 31/hr');
    expect(formatActiveRates({ avgActiveRatePerHour: 28 })).toBe('Avg: 28/hr (active time)');
    expect(formatActiveRates({ ratePerHour: 28.5 })).toBe('28.5/hr');
    expect(formatActiveRates({ currentRatePerHour: 31, avgActiveRatePerHour: 28, ratePerHour: 28.5 })).toBe('Live: 31/hr · Avg: 28/hr (active time)');
    expect(activeRateTitle({ activeMinutes: 142 })).toBe('142 minutes of active exporting counted');
    expect(formatEta(86.8)).toBe('3d 14h');
    expect(progressPercent(sample.counts)).toBe(8.6);
    expect(relativeAgo('2026-12-21T04:12:04Z', Date.parse('2026-12-21T04:12:10Z'))).toBe('just now');
  });
  it('picks Pause, Resume, Start, or Scan New and splits overflow controls cleanly', () => {
    expect(primaryControl({ state: 'running' })).toMatchObject({ action: 'pause' });
    expect(primaryControl({ state: 'paused' })).toMatchObject({ action: 'resume' });
    expect(primaryControl({ state: 'stopped', counts: { remaining: 0 } })).toMatchObject({ action: 'scan_new', label: 'Scan New' });
    expect(primaryControl({ state: 'stopped', counts: { remaining: 5 } })).toMatchObject({ action: 'start', label: 'Start' });
    expect(visibleActions(normalizeStatus(sample)).map((a) => a.action)).toEqual(['pause', 'stop']);
    expect(visibleActions(normalizeStatus({ ...sample, state: 'paused', running: false, paused: true })).map((a) => a.action)).toEqual(['resume', 'stop']);
    expect(visibleActions(normalizeStatus({ ...sample, state: 'stopped', running: false, paused: false })).map((a) => a.action)).toEqual(['start', 'scan_new']);
    expect(visibleActions(normalizeStatus({ ...sample, state: 'stopped', running: false, paused: false, counts: { ...sample.counts, remaining: 0 } })).map((a) => a.action)).toEqual(['scan_new']);
    expect(overflowActions(normalizeStatus(sample)).map((a) => a.action)).toEqual(['restart', 'full_rescan', 'retry_failed', 'send_logs']);
    expect(overflowActions(normalizeStatus(sample)).find((a) => a.action === 'retry_failed')).toMatchObject({ label: 'Retry Failed (2)', disabled: false });
    expect(overflowActions(normalizeStatus({ ...sample, counts: { ...sample.counts, failed: 0 }, recentFailed: [] })).find((a) => a.action === 'retry_failed')).toMatchObject({ disabled: true });
    expect(makeCommand('pause', 1700000000000)).toEqual({
      id: 'cmd-1700000000000', action: 'pause', requestedAt: '2023-11-14T22:13:20.000Z', source: 'musicman-settings',
    });
    expect(makeCommand('send_logs', 1700000000000)).toEqual({
      id: 'cmd-1700000000000', action: 'send_logs', requestedAt: '2023-11-14T22:13:20.000Z', source: 'musicman-settings',
    });
    expect(pendingLabel('send_logs')).toBe(SEND_LOGS_PENDING);
  });
  it('formats lastLogsSentAt and lastLogsStatus in plain English', () => {
    const sent = normalizeStatus({ ...sample, lastLogsSentAt: '2026-12-21T04:16:00Z', lastLogsStatus: 'ok' });
    expect(sent.lastLogsSentAt).toBe('2026-12-21T04:16:00Z');
    expect(logsStatusCopy(sent, Date.parse('2026-12-21T04:18:00Z'))).toBe('Logs sent to MusicManager · 2m ago');
    expect(logsStatusFailed('error')).toBe(true);
    expect(logsStatusFailed({ status: 'failed', message: 'disk full' })).toBe(true);
    expect(logsStatusCopy(normalizeStatus({ ...sample, lastLogsStatus: 'error' }))).toBe(LOGS_ERROR_COPY);
    expect(commandResultMessage({ action: 'send_logs', status: 'ok' }, sent, Date.parse('2026-12-21T04:18:00Z'))).toBe(LOGS_SENT_COPY + ' · 2m ago');
    expect(commandResultMessage({ action: 'send_logs', status: 'error' }, sent)).toBe(LOGS_ERROR_COPY);
    expect(sendLogsConfirmed(normalizeStatus({ ...sample, lastCommandAck: { id: 'cmd-9', action: 'send_logs', status: 'ok' } }), { pendingId: 'cmd-9' })).toBe(true);
    expect(sendLogsConfirmed(normalizeStatus({ ...sample, lastLogsSentAt: '2026-12-21T04:18:01Z' }), { pendingAt: '2026-12-21T04:18:00Z', previousSentAt: '' })).toBe(true);
    expect(sendLogsConfirmed(normalizeStatus({ ...sample, lastLogsSentAt: '2026-12-21T04:10:00Z' }), { pendingAt: '2026-12-21T04:18:00Z', previousSentAt: '2026-12-21T04:10:00Z' })).toBe(false);
  });
});

describe('suno exporter markup', () => {
  it('renders the connected card with pills, progress, songs, actions, log and failures', () => {
    const html = renderExporterConnected(sample, { logOpen: true, failedOpen: true, now: Date.parse('2026-12-21T04:18:20Z') });
    expect(html).toContain('Running');
    expect(html).toContain('61 left');
    expect(html).toContain('234 / 2709');
    expect(html).toContain('8.6%');
    expect(html).toContain('Heading West!');
    expect(html).toContain('data-suno="pause"');
    expect(html).toContain('data-suno="send_logs"');
    expect(html).toContain('Send Logs');
    expect(html).toContain('data-suno="refresh"');
    expect(html).toContain('Recent activity');
    expect(html).toContain('line 25');
    expect(html).not.toContain('line 5');
    expect(html).toContain('Broken Song');
    expect(html).toContain('28.5/hr');
    expect(html).toContain('Status Check');
    expect(html).toContain('Starts from untouched songs');
    expect(html).toContain('Retry Failed');
    expect(html).toContain('suno-failed-banner');
    expect(html).toContain('suno-controls-menu');
    expect(html).toContain('Full Library Rescan');
    expect(html).toContain('suno-retry_failed');
    expect(html).not.toContain('heartbeat');
    expect(html).not.toContain('127.0.0.1');
  });
  it('shows Send Logs while paused or stopped, Sending logs while in flight, and the sent confirmation', () => {
    const paused = renderExporterConnected({ ...sample, state: 'paused', running: false, paused: true }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(paused).toContain('data-suno="send_logs"');
    expect(paused).toContain('data-suno="resume"');
    const stopped = renderExporterConnected({ ...sample, state: 'stopped', running: false, paused: false }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(stopped).toContain('data-suno="send_logs"');
    expect(stopped).toContain('data-suno="start"');
    const sending = renderExporterConnected(sample, { pending: 'wait', pendingAction: 'send_logs', awaitingAck: true, message: SEND_LOGS_PENDING, now: Date.parse('2026-12-21T04:18:20Z') });
    expect(sending).toContain('Sending logs…');
    expect(sending).toMatch(/data-testid="suno-send_logs"[^>]*disabled/);
    const sent = renderExporterConnected({ ...sample, lastLogsSentAt: '2026-12-21T04:16:20Z', lastLogsStatus: 'ok' }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(sent).toContain('Logs sent to MusicManager · 2m ago');
    const failed = renderExporterConnected({ ...sample, lastLogsStatus: 'error' }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(failed).toContain(LOGS_ERROR_COPY);
  });
  it('shows live and average active rates, and falls back to ratePerHour', () => {
    const live = renderExporterConnected({ ...sample, currentRatePerHour: 31, avgActiveRatePerHour: 28, activeMinutes: 142 }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(live).toContain('Live: 31/hr · Avg: 28/hr (active time)');
    expect(live).toContain('title="142 minutes of active exporting counted"');
    expect(live).not.toContain('28.5/hr');
    const fallback = renderExporterConnected(sample, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(fallback).toContain('28.5/hr');
    expect(fallback).not.toContain('Live:');
    const liveOnly = renderExporterConnected({ ...sample, ratePerHour: null, currentRatePerHour: 31 }, { now: Date.parse('2026-12-21T04:18:20Z') });
    expect(liveOnly).toContain('Live: 31/hr');
    expect(liveOnly).not.toContain('Avg:');
  });
  it('renders Offline, waiting and disconnected states', () => {
    const html = renderExporterConnected(sample, { now: Date.parse('2026-12-21T04:20:00Z') });
    expect(html).toContain('Offline');
    expect(html).toContain('Offline. Last update 2m ago from UserSurface');
    expect(renderExporterWaiting()).toContain(WAITING_COPY);
    expect(renderExporterDisconnected()).toContain(CONNECT_COPY);
    expect(renderExporterPanel({ kind: 'missing' })).toContain(WAITING_COPY);
    expect(renderExporterPanel({ kind: 'disconnected' })).toContain(CONNECT_COPY);
  });
});

describe('suno exporter Drive reads, writes and polling', () => {
  it('reads a fresh heartbeat from the adapter and reports missing or disconnected', async () => {
    const adapter = {
      isConfigured: () => true, hasValidToken: () => true, ensureAuth: async () => true,
      getExporterStatusMeta: async () => ({ id: 'st1' }),
      readExporterStatus: async () => sample,
    };
    await expect(readExporterHeartbeat(adapter)).resolves.toMatchObject({ kind: 'ok', status: { state: 'running' } });
    adapter.getExporterStatusMeta = async () => null;
    await expect(readExporterHeartbeat(adapter)).resolves.toEqual({ kind: 'missing' });
    adapter.hasValidToken = () => false;
    await expect(readExporterHeartbeat(adapter)).resolves.toEqual({ kind: 'disconnected' });
  });
  it('writes exporter-command.json through the adapter', async () => {
    const writes = [];
    const adapter = {
      isConfigured: () => true, hasValidToken: () => true,
      getExporterCommandMeta: async () => ({ id: 'cmdfile' }),
      writeExporterCommand: async (obj, id) => { writes.push({ obj, id }); },
    };
    const cmd = await writeExporterCommand(adapter, 'pause', 42);
    expect(cmd).toMatchObject({ id: 'cmd-42', action: 'pause', source: 'musicman-settings' });
    expect(writes).toEqual([{ obj: cmd, id: 'cmdfile' }]);
    const logs = await writeExporterCommand(adapter, 'send_logs', 99);
    expect(logs).toMatchObject({ id: 'cmd-99', action: 'send_logs', source: 'musicman-settings' });
    expect(writes[1]).toEqual({ obj: logs, id: 'cmdfile' });
  });
  it('does not overlap polls, can speed up while waiting for an ack, and stop ends polling', async () => {
    vi.useFakeTimers();
    let resolveRead;
    const read = vi.fn(() => new Promise((resolve) => { resolveRead = resolve; }));
    const onResult = vi.fn();
    const poller = createExporterPoller({ read, onResult, intervalMs: 10000 });
    poller.start();
    expect(read).toHaveBeenCalledTimes(1);
    await poller.poll();
    expect(read).toHaveBeenCalledTimes(1);
    poller.setIntervalMs(2500);
    expect(poller.intervalMs()).toBe(2500);
    poller.stop();
    expect(poller.isPolling()).toBe(false);
    resolveRead({ kind: 'ok', status: sample });
    await Promise.resolve();
    expect(onResult).not.toHaveBeenCalled();
  });
});
