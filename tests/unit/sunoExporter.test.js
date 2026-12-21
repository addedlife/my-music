import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  normalizeStatus, downloadsRemainingLabel, formatEta, formatRate, progressPercent, relativeAgo,
  isHeartbeatStale, offlineCopy, displayState, primaryControl, visibleActions, makeCommand,
  renderExporterConnected, renderExporterWaiting, renderExporterDisconnected, renderExporterPanel,
  createExporterPoller, readExporterHeartbeat, writeExporterCommand, CONNECT_COPY, WAITING_COPY, STALE_MS,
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
    expect(offlineCopy(normalizeStatus(sample), now)).toBe('Offline (last seen 2m ago on UserSurface)');
    expect(STALE_MS).toBe(90000);
  });
  it('formats remaining downloads, pace and ETA', () => {
    expect(downloadsRemainingLabel(61)).toBe('61 left');
    expect(formatRate(28.5)).toBe('28.5/hr');
    expect(formatEta(86.8)).toBe('3d 14h');
    expect(progressPercent(sample.counts)).toBe(8.6);
    expect(relativeAgo('2026-12-21T04:12:04Z', Date.parse('2026-12-21T04:12:10Z'))).toBe('just now');
  });
  it('picks Pause, Resume or Start and builds a Drive command payload', () => {
    expect(primaryControl({ state: 'running' })).toMatchObject({ action: 'pause' });
    expect(primaryControl({ state: 'paused' })).toMatchObject({ action: 'resume' });
    expect(visibleActions(normalizeStatus(sample)).map((a) => a.action)).toEqual(['pause', 'stop', 'restart', 'retry_failed']);
    expect(makeCommand('pause', 1700000000000)).toEqual({
      id: 'cmd-1700000000000', action: 'pause', requestedAt: '2023-11-14T22:13:20.000Z', source: 'musicman-settings',
    });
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
    expect(html).toContain('data-suno="refresh"');
    expect(html).toContain('Live Log');
    expect(html).toContain('line 25');
    expect(html).not.toContain('line 5');
    expect(html).toContain('Broken Song');
    expect(html).not.toContain('127.0.0.1');
  });
  it('renders Offline, waiting and disconnected states', () => {
    const html = renderExporterConnected(sample, { now: Date.parse('2026-12-21T04:20:00Z') });
    expect(html).toContain('Offline');
    expect(html).toContain('Offline (last seen 2m ago on UserSurface)');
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
