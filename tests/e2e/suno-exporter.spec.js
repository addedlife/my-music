import { test, expect } from '@playwright/test';

const STATUS_KEY = 'dmp-mock-drive:exporter-status';
const COMMAND_KEY = 'dmp-mock-drive:exporter-command';

const runningStatus = (over = {}) => ({
  updatedAt: new Date().toISOString(), host: 'UserSurface',
  state: 'running', running: true, paused: false, stopping: false, pid: 12345, uptimeSec: 1200, keepAwake: true,
  downloadsRemaining: 61,
  currentSong: { title: 'Heading West!', id: 'song-1', phase: 'rest' },
  counts: { done: 234, total: 2709, remaining: 2475, failed: 2, percent: 8.6 },
  ratePerHour: 28.5, etaHours: 86.8,
  lastSynced: { title: 'Heading West! (2)', time: new Date(Date.now() - 120000).toISOString() },
  recentFailed: [{ title: 'Broken Song', id: 'fail-1', error: 'download timeout' }],
  logTail: ['[2026-12-20 11:12:13 PM ET] synced Heading West!', '[2026-12-20 11:12:16 PM ET] next song'],
  lastCommandAck: null,
  ...over,
});

async function bootSettings(page) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('view-offline').locator('h1')).toHaveText('Settings');
}

async function seedStatus(page, status) {
  await page.evaluate(({ key, status }) => localStorage.setItem(key, JSON.stringify(status)), { key: STATUS_KEY, status });
}

test('Settings Suno Exporter shows the Drive heartbeat, progress, songs, actions, log and failures', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus());
  await page.getByTestId('suno-refresh').click();
  const card = page.getByTestId('suno-exporter');
  await expect(card.getByTestId('suno-state')).toHaveText('Running');
  await expect(card.getByTestId('suno-remaining')).toHaveText('61 left');
  await expect(card.getByTestId('suno-progress')).toBeVisible();
  await expect(card.getByTestId('suno-counts')).toContainText('234 / 2709');
  await expect(card.getByTestId('suno-counts')).toContainText('8.6%');
  await expect(card.getByTestId('suno-counts')).toContainText('2475 remaining');
  await expect(card.getByTestId('suno-counts')).toContainText('2 failed');
  await expect(card.getByTestId('suno-counts')).toContainText('28.5/hr');
  await expect(card.getByTestId('suno-current')).toContainText('Heading West!');
  await expect(card.getByTestId('suno-current')).toContainText('rest');
  await expect(card.getByTestId('suno-last')).toContainText('Heading West! (2)');
  await expect(card.getByTestId('suno-pause')).toBeVisible();
  await expect(card.getByTestId('suno-stop')).toBeVisible();
  await expect(card.getByTestId('suno-restart')).toBeVisible();
  await expect(card.getByTestId('suno-send_logs')).toBeVisible();
  await expect(card.getByTestId('suno-send_logs')).toHaveText('Send Logs');
  await expect(card.getByTestId('suno-restart-note')).toHaveText('Starts from untouched songs');
  await expect(card.getByTestId('suno-retry_failed')).toBeVisible();
  await expect(card.getByTestId('suno-retry_failed')).toHaveText('Retry Failed');
  await expect(card.getByTestId('suno-refresh')).toHaveText('Status Check');
  await card.getByTestId('suno-log').locator('summary').click();
  await expect(card.getByTestId('suno-log-body')).toContainText('synced Heading West!');
  await card.getByTestId('suno-failed').locator('summary').click();
  await expect(card.getByTestId('suno-failed-list')).toContainText('Broken Song');
  await expect(card.getByTestId('suno-failed-list')).toContainText('download timeout');
});

test('Settings Suno Exporter shows Offline when the Drive heartbeat is older than 90 seconds', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus({ updatedAt: new Date(Date.now() - 120000).toISOString() }));
  await page.getByTestId('suno-refresh').click();
  const card = page.getByTestId('suno-exporter');
  await expect(card.getByTestId('suno-state')).toHaveText('Offline');
  await expect(card.getByTestId('suno-offline')).toContainText('Offline. Last update');
  await expect(card.getByTestId('suno-offline')).toContainText('UserSurface');
});

test('Settings Suno Exporter waits when exporter-status.json is missing', async ({ page }) => {
  await bootSettings(page);
  await expect(page.getByTestId('suno-waiting')).toHaveText('Waiting for the Surface to send progress…');
  await expect(page.getByTestId('suno-refresh')).toBeVisible();
});

test('Settings Suno Exporter shows live and average active rates, and falls back to ratePerHour', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus({ currentRatePerHour: 31, avgActiveRatePerHour: 28, activeMinutes: 142 }));
  await page.getByTestId('suno-refresh').click();
  const card = page.getByTestId('suno-exporter');
  await expect(card.getByTestId('suno-counts')).toContainText('Live: 31/hr · Avg: 28/hr (active time)');
  await expect(card.getByTestId('suno-counts')).toHaveAttribute('title', '142 minutes of active exporting counted');
  await seedStatus(page, runningStatus());
  await page.getByTestId('suno-refresh').click();
  await expect(card.getByTestId('suno-counts')).toContainText('28.5/hr');
  await expect(card.getByTestId('suno-counts')).not.toContainText('Live:');
});

test('Pause writes exporter-command.json and clears pending when lastCommandAck matches', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus());
  await page.getByTestId('suno-refresh').click();
  await expect(page.getByTestId('suno-state')).toHaveText('Running');
  await page.getByTestId('suno-pause').click();
  await expect(page.getByTestId('suno-feedback')).toContainText('Waiting for UserSurface to respond');
  const cmd = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), COMMAND_KEY);
  expect(cmd).toMatchObject({ action: 'pause', source: 'musicman-settings' });
  expect(cmd.id).toMatch(/^cmd-/);
  await seedStatus(page, runningStatus({
    state: 'paused', running: false, paused: true,
    lastCommandAck: { id: cmd.id, action: 'pause', status: 'ok', message: 'Paused', handledAt: new Date().toISOString() },
  }));
  await expect(page.getByTestId('suno-state')).toHaveText('Paused', { timeout: 8000 });
  await expect(page.getByTestId('suno-resume')).toBeVisible();
  await expect(page.getByTestId('suno-feedback')).toContainText('Paused');
});

test('Send Logs writes exporter-command.json, shows Sending logs, and confirms from lastLogsSentAt', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus({ state: 'paused', running: false, paused: true }));
  await page.getByTestId('suno-refresh').click();
  await expect(page.getByTestId('suno-state')).toHaveText('Paused');
  await expect(page.getByTestId('suno-send_logs')).toBeVisible();
  await expect(page.getByTestId('suno-send_logs')).toBeEnabled();
  await page.getByTestId('suno-send_logs').click();
  await expect(page.getByTestId('suno-feedback')).toHaveText('Sending logs…');
  await expect(page.getByTestId('suno-send_logs')).toBeDisabled();
  await expect.poll(async () => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), COMMAND_KEY)).toMatchObject({ action: 'send_logs', source: 'musicman-settings' });
  const cmd = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) || 'null'), COMMAND_KEY);
  expect(cmd.id).toMatch(/^cmd-/);
  expect(cmd.requestedAt).toBeTruthy();
  const sentAt = new Date(Date.now() - 120000).toISOString();
  await seedStatus(page, runningStatus({
    state: 'paused', running: false, paused: true,
    lastCommandAck: { id: cmd.id, action: 'send_logs', status: 'ok', message: 'Logs sent', handledAt: new Date().toISOString() },
    lastLogsSentAt: sentAt,
    lastLogsStatus: 'ok',
  }));
  await expect(page.getByTestId('suno-feedback')).toContainText('Logs sent to MusicManager', { timeout: 8000 });
  await expect(page.getByTestId('suno-feedback')).toContainText('2m ago');
  await expect(page.getByTestId('suno-send_logs')).toBeEnabled();
});

test('Suno Exporter polling stops when leaving Settings', async ({ page }) => {
  await bootSettings(page);
  await expect(page.getByTestId('suno-waiting')).toBeVisible();
  const afterOpen = await page.evaluate(() => window.__dmp.adapter.exporterReads);
  expect(afterOpen).toBeGreaterThan(0);
  await page.getByTestId('tab-library').click();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  const afterLeave = await page.evaluate(() => window.__dmp.adapter.exporterReads);
  await page.waitForTimeout(11000);
  const afterWait = await page.evaluate(() => window.__dmp.adapter.exporterReads);
  expect(afterWait).toBe(afterLeave);
});

test('@phone Settings Suno Exporter offline card fits the phone layout', async ({ page }) => {
  await bootSettings(page);
  await seedStatus(page, runningStatus({ updatedAt: new Date(Date.now() - 180000).toISOString() }));
  await page.getByTestId('suno-refresh').click();
  const card = page.getByTestId('suno-exporter');
  await expect(card.getByTestId('suno-state')).toHaveText('Offline');
  await expect(card.getByTestId('suno-offline')).toBeVisible();
  const box = await card.boundingBox();
  expect(box.width).toBeLessThanOrEqual(page.viewportSize().width);
});
