// Review screenshots (demo data only). Output: screenshots-review/ (gitignored)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
mkdirSync('screenshots-review', { recursive: true });
const base = process.argv[2] || 'http://127.0.0.1:4174/';
const b = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
for (const [name, vp] of [['desktop', { width: 1280, height: 800 }], ['ipad', { width: 768, height: 1024 }]]) {
  const p = await b.newPage({ viewport: vp, deviceScaleFactor: 1 });
  await p.goto(base + '?demo=1');
  await p.waitForSelector('[data-testid=track-row]');
  // seed some realistic state
  await p.evaluate(() => { const c = window.__dmp; const ids = c.store.tracks.map((t) => t.fileId); ids.slice(0, 12).forEach((id, i) => c.actions.rate(id, (i % 5) + 1)); [1, 4, 7].forEach((i) => c.actions.toggleLike(ids[i])); });
  await p.locator('[data-testid=track-row]').nth(2).locator('[data-act=dl]').click();
  await p.locator('[data-testid=track-row]').nth(0).locator('.row-meta').click();
  await p.waitForTimeout(2500);
  await p.evaluate(() => window.__dmp.engine.pause());
  await p.waitForTimeout(3000);
  await p.screenshot({ path: 'screenshots-review/' + name + '-library.png' });
  await p.getByTestId('search-input').fill('בדיקה');
  await p.waitForTimeout(300);
  await p.locator('[data-testid=track-row]').first().locator('.row-meta').click();
  await p.waitForTimeout(400);
  await p.evaluate(() => window.__dmp.engine.pause());
  await p.getByTestId('mini-open').click();
  await p.waitForTimeout(700);
  await p.screenshot({ path: 'screenshots-review/' + name + '-nowplaying.png' });
  await p.getByTestId('sheet-close').click();
  await p.getByTestId('tab-playlists').click();
  await p.waitForTimeout(400);
  await p.screenshot({ path: 'screenshots-review/' + name + '-playlists.png' });
  await p.getByTestId('tab-metrics').click();
  await p.waitForTimeout(400);
  await p.screenshot({ path: 'screenshots-review/' + name + '-metrics.png' });
  await p.getByTestId('tab-offline').click();
  await p.waitForTimeout(500);
  await p.screenshot({ path: 'screenshots-review/' + name + '-offline.png' });
  await p.close();
}
await b.close();
console.log('done');
