import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const ARTIFACTS = '/opt/cursor/artifacts';

async function boot(page) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.waitForFunction(() => window.__dmp && window.__dmp.store.driveInfo && window.__dmp.store.driveInfo.size > 0 && window.__dmp.sync && !window.__dmp.sync.busy);
}

async function seedUploadLibrary(page) {
  await page.evaluate(() => {
    const c = window.__dmp;
    const extras = [
      { fileId: 'ex-first', title: 'Extra Earlier', created: '2026-03-01 10:00', durationSec: 90, durationText: '1:30', filename: 'ex-first.mp3' },
      { fileId: 'ex-drive', title: 'Drive Fallback', created: '2025-01-01 10:00', durationSec: 90, durationText: '1:30', filename: 'ex-drive.mp3' },
      { fileId: 'ex-iso-old', title: 'ISO Older', uploadedAt: '2026-12-19T08:00:00Z', created: '2026-12-21 10:00', durationSec: 90, durationText: '1:30', filename: 'ex-iso-old.mp3' },
      { fileId: 'ex-last', title: 'Extra Later', created: '2026-02-01 10:00', durationSec: 90, durationText: '1:30', filename: 'ex-last.mp3' },
      { fileId: 'ex-iso', title: 'ISO Newest', uploadedAt: '2026-12-20T22:15:44Z', created: '2025-06-01 10:00', durationSec: 90, durationText: '1:30', filename: 'ex-iso.mp3' },
    ];
    const index = {
      tracks: [
        { fileId: 'idx-old', title: 'Index Older', created: '2024-01-01 10:00', durationSec: 90, durationText: '1:30', filename: 'idx-old.mp3' },
        { fileId: 'idx-new', title: 'Index Newer', created: '2025-06-01 10:00', durationSec: 90, durationText: '1:30', filename: 'idx-new.mp3' },
      ],
    };
    c.store.driveInfo = new Map([['ex-drive', { createdTime: '2026-12-19T12:00:00Z' }]]);
    c.store.setIndex(index, extras);
  });
  await expect(page.getByTestId('count')).toHaveText('7 songs');
}

const titles = async (page) => page.locator('[data-testid=track-row] .row-title').allInnerTexts();

function bgAlpha(color) {
  const s = String(color);
  const rgba = s.match(/rgba?\(([^)]+)\)/);
  if (rgba) {
    const parts = rgba[1].split(/[,\s/]+/).filter(Boolean);
    return parts.length >= 4 ? Number(parts[3]) : 1;
  }
  const slash = s.match(/\/\s*([0-9.]+)\s*\)/);
  return slash ? Number(slash[1]) : 1;
}

async function popoverSurface(page, testid) {
  const el = page.getByTestId(testid);
  await expect(el).toBeVisible();
  await expect(el).toHaveClass(/in/);
  await expect.poll(async () => el.evaluate((node) => getComputedStyle(node).opacity)).toBe('1');
  return el.evaluate((node) => {
    const s = getComputedStyle(node);
    return { background: s.backgroundColor, border: s.borderTopColor, shadow: s.boxShadow, opacity: s.opacity };
  });
}

test('Recently Uploaded orders by ISO uploadedAt, Drive createdTime, extra reverse order, then created @phone', async ({ page }) => {
  await boot(page);
  await seedUploadLibrary(page);
  await page.getByTestId('sort-btn').click();
  await expect(page.getByTestId('sort-uploaded')).toHaveText('Recently Uploaded');
  await page.getByTestId('sort-uploaded').click();
  await expect(page.getByTestId('sort-label')).toHaveText('Recently Uploaded');
  expect(await titles(page)).toEqual([
    'ISO Newest',
    'Drive Fallback',
    'ISO Older',
    'Extra Later',
    'Extra Earlier',
    'Index Newer',
    'Index Older',
  ]);

  await page.getByTestId('search-input').fill('Extra');
  await expect(page.getByTestId('count')).toHaveText('2 songs');
  expect(await titles(page)).toEqual(['Extra Later', 'Extra Earlier']);
  await page.getByTestId('search-clear').click();
  await expect(page.getByTestId('count')).toHaveText('7 songs');

  await page.getByTestId('filters-btn').click();
  await page.getByTestId('filters-done').click();
  await expect(page.getByTestId('sort-label')).toHaveText('Recently Uploaded');
  expect((await titles(page))[0]).toBe('ISO Newest');
});

test('Recently Uploaded stays selected after pull-to-refresh @phone', async ({ page }) => {
  await boot(page);
  await page.getByTestId('sort-btn').click();
  await page.getByTestId('sort-uploaded').click();
  await expect(page.getByTestId('sort-label')).toHaveText('Recently Uploaded');
  const addedAt = new Date().toISOString();
  await page.evaluate((addedAt) => {
    localStorage.setItem('dmp-mock-drive:library-extra', JSON.stringify({
      modifiedTime: addedAt,
      data: {
        version: 1,
        tracks: [
          { fileId: 'live-new-sort', title: 'Just Uploaded Song', created: '2026-11-01 07:25', uploadedAt: addedAt, durationSec: 90, durationText: '1:30', filename: 'live-new-sort.mp3' },
        ],
        deleted: [],
      },
    }));
  }, addedAt);
  await page.evaluate(() => window.__dmp.sync.refreshLibrary());
  await expect(page.getByTestId('sort-label')).toHaveText('Recently Uploaded');
  await expect(page.getByTestId('track-row').first()).toContainText('Just Uploaded Song');
});

test('sort and filter dropdowns are opaque on desktop', async ({ page }, testInfo) => {
  await boot(page);
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.getByTestId('sort-btn').click();
  const sort = await popoverSurface(page, 'sort-menu');
  expect(bgAlpha(sort.background)).toBeGreaterThanOrEqual(0.96);
  expect(Number(sort.opacity)).toBeGreaterThanOrEqual(0.99);
  expect(sort.shadow).not.toBe('none');
  if (testInfo.project.name === 'desktop') await page.screenshot({ path: ARTIFACTS + '/sort_dropdown_desktop.png' });
  await page.getByTestId('sort-title').click();

  await page.getByTestId('filters-btn').click();
  const filters = await popoverSurface(page, 'filters-pop');
  expect(bgAlpha(filters.background)).toBeGreaterThanOrEqual(0.96);
  expect(Number(filters.opacity)).toBeGreaterThanOrEqual(0.99);
  if (testInfo.project.name === 'desktop') await page.screenshot({ path: ARTIFACTS + '/filter_dropdown_desktop.png' });
  await page.getByTestId('filters-done').click();
  await page.getByTestId('theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByTestId('sort-btn').click();
  const lightSort = await popoverSurface(page, 'sort-menu');
  expect(bgAlpha(lightSort.background)).toBeGreaterThanOrEqual(0.96);
  if (testInfo.project.name === 'desktop') await page.screenshot({ path: ARTIFACTS + '/sort_dropdown_desktop_light.png' });
});

test('sort and filter dropdowns are opaque on phone @phone', async ({ page }) => {
  await boot(page);
  mkdirSync(ARTIFACTS, { recursive: true });
  await page.getByTestId('sort-btn').click();
  const sort = await popoverSurface(page, 'sort-menu');
  expect(bgAlpha(sort.background)).toBeGreaterThanOrEqual(0.96);
  expect(Number(sort.opacity)).toBeGreaterThanOrEqual(0.99);
  await page.screenshot({ path: ARTIFACTS + '/sort_dropdown_phone.png' });
  await page.getByTestId('sort-uploaded').click();

  await page.getByTestId('filters-btn').click();
  const filters = await popoverSurface(page, 'filters-pop');
  expect(bgAlpha(filters.background)).toBeGreaterThanOrEqual(0.96);
  await page.screenshot({ path: ARTIFACTS + '/filter_dropdown_phone.png' });
});
