// Screenshots of the bug log at the three review sizes. Usage: SHOTS_DIR=... PORT=4399 node scripts/buglog-shots.mjs (preview server must be running)
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
const out = process.env.SHOTS_DIR || 'screenshots-review/buglog';
const port = process.env.PORT || 4173;
mkdirSync(out, { recursive: true });
const sizes = [['desktop', 1280, 800, false], ['ipad', 768, 1024, true], ['phone', 390, 844, true]];
const browser = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
for (const [name, width, height, touch] of sizes) {
  const ctx = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: name === 'phone', deviceScaleFactor: name === 'desktop' ? 1 : 2, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:' + port + '/?demo=1');
  await page.getByTestId('track-row').first().waitFor();
  await page.screenshot({ path: out + '/' + name + '-library-fab.png' });
  await page.getByTestId('track-row').first().dblclick().catch(() => {});
  await page.waitForTimeout(400);
  await page.getByTestId('tab-playlists').click(); await page.waitForTimeout(300);
  await page.screenshot({ path: out + '/' + name + '-playlists-fab.png' });
  await page.getByTestId('tab-library').click();
  await page.getByTestId('mini-open').click(); await page.waitForTimeout(600);
  await page.screenshot({ path: out + '/' + name + '-nowplaying-fab.png' });
  await page.keyboard.press('Escape'); await page.waitForTimeout(500);
  if (await page.getByTestId('now-playing').isVisible().catch(() => false)) { await page.getByTestId('np-close').click().catch(() => {}); await page.waitForTimeout(500); }
  await page.getByTestId('buglog-fab').click();
  await page.getByTestId('buglog-text').fill('The lock screen shows the wrong song after skipping twice.');
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + '/' + name + '-sheet-compose.png' });
  
  await page.getByTestId('buglog-add').click();
  await page.getByTestId('buglog-type-idea').click();
  await page.getByTestId('buglog-text').fill('Add a sleep timer button on the lock screen.');
  await page.getByTestId('buglog-add').click();
  await page.getByTestId('buglog-row').first().locator('[data-act=toggle]').click();
  await page.waitForTimeout(3200);
  await page.screenshot({ path: out + '/' + name + '-sheet-list.png' });
  await ctx.close();
}
await browser.close();
console.log('done');
