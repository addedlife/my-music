import { test, expect } from '@playwright/test';

async function boot(page) {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await expect(page.getByTestId('count')).toHaveText('30 songs');
}

async function pullLibrary(page) {
  const row = page.getByTestId('track-row').first();
  await expect(row).toBeVisible();
  let box = await row.boundingBox();
  await expect.poll(async () => { box = await row.boundingBox(); return box && box.width; }).toBeGreaterThan(0);
  const x = box.x + Math.min(80, box.width / 2);
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 190, { steps: 14 });
  await expect(page.getByTestId('ptr-indicator')).toHaveClass(/on/);
  await page.mouse.up();
  await expect(page.getByTestId('ptr-indicator')).not.toHaveClass(/busy/);
}

test('Library pull-to-refresh loads a newly written extra song and marks it just added @phone', async ({ page }) => {
  await boot(page);
  const addedAt = new Date().toISOString();
  await page.evaluate((addedAt) => {
    localStorage.setItem('dmp-mock-drive:library-extra', JSON.stringify({
      modifiedTime: addedAt,
      data: {
        version: 1,
        tracks: [
          { fileId: 'live-new-1', title: 'Live Export Song', created: addedAt.slice(0, 16).replace('T', ' '), addedAt, durationSec: 120, durationText: '2:00', model: 'Suno 6-mini (chirp-goose)', archive: '2026-12', filename: 'live-new-1.mp3' },
          { fileId: 'live-old-1', title: 'Undated Extra Song', durationSec: 90, durationText: '1:30', model: 'Suno 5.5 (chirp-fenix)', archive: '2026-11', filename: 'live-old-1.mp3' },
          { fileId: 'live-stale-1', title: 'Seven Hour Song', created: '2026-12-20 08:00', addedAt: new Date(Date.now() - 7 * 3600e3).toISOString(), durationSec: 90, durationText: '1:30', archive: '2026-12', filename: 'live-stale-1.mp3' },
        ],
        deleted: [],
      },
    }));
  }, addedAt);

  await pullLibrary(page);
  await expect(page.getByTestId('count')).toHaveText('33 songs');
  const fresh = page.getByTestId('track-row').filter({ hasText: 'Live Export Song' });
  await expect(fresh).toBeVisible();
  await expect(fresh.getByTestId('just-added')).toBeVisible();
  await expect(page.getByTestId('track-row').filter({ hasText: 'Undated Extra Song' }).getByTestId('just-added')).toHaveCount(0);
  await expect(page.getByTestId('track-row').filter({ hasText: 'Seven Hour Song' }).getByTestId('just-added')).toHaveCount(0);

  await fresh.locator('[data-act="play"]').first().click();
  await expect(fresh.getByTestId('just-added')).toHaveCount(0);
});

test('Library pull-to-refresh does not fire while the list is scrolled @phone', async ({ page }) => {
  await boot(page);
  const scroller = page.getByTestId('view-scroller');
  await scroller.evaluate((el) => { el.scrollTop = 240; });
  const before = await page.getByTestId('count').innerText();
  const box = await scroller.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 120);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 280, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByTestId('ptr-indicator')).not.toHaveClass(/busy/);
  await expect(page.getByTestId('count')).toHaveText(before);
});
