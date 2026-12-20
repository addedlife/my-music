import { test, expect } from '@playwright/test';
import { FakeDrive, buildMp3 } from './fakeDrive.js';

async function setup(page) {
  const d = new FakeDrive();
  const mp3 = buildMp3({ title: 'Auth Song' });
  d.put('auth1', 'auth1.mp3', mp3);
  d.addToIndex('auth1', 'Auth Song', mp3.length, 0);
  await d.install(page);
  await page.goto('/');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  return d;
}

test('a still-valid Drive token survives reload without a reconnect prompt', async ({ page }) => {
  await setup(page);
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('dmp:token') || 'null'));
  expect(stored && stored.token).toBe('fake');
  expect(stored.expiry).toBeGreaterThan(Date.now());

  await page.reload();
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(page.getByTestId('reconnect-banner')).toHaveCount(0);
  await page.getByTestId('tab-offline').click();
  await expect(page.getByTestId('conn-status')).toContainText('Connected to Google Drive');
});

test('an expired Drive token asks to reconnect only after silent refresh cannot restore it', async ({ page }) => {
  await setup(page);
  await page.evaluate(() => {
    localStorage.setItem('dmp:token', JSON.stringify({ token: 'expired', expiry: Date.now() - 1000, scope: '' }));
    localStorage.setItem('dmp:consented', '1');
  });
  await page.reload();
  await expect(page.getByTestId('reconnect-banner')).toBeVisible();
  await expect(page.getByTestId('reconnect')).toHaveText('Reconnect Google Drive');
});
