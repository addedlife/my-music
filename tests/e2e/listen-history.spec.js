import { test, expect } from '@playwright/test';

test('a play event in history keeps growing to the whole session, so the 30-day time matches the total', async ({ page }) => {
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  await page.evaluate(() => { const e = window.__dmp.engine; e.cycleRepeat(); e.cycleRepeat(); }); // repeat one: the 1.5 s demo tone loops
  await page.getByTestId('search-input').fill('Homeward');
  await page.getByTestId('play-all').click();
  await page.waitForTimeout(5000);
  await page.evaluate(() => window.__dmp.engine.toggle()); // pause commits the listen time
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const st = window.__dmp.store.state;
    const evs = st.recentHistory.filter((e) => e.type === 'play');
    return { events: evs.length, hist: evs.reduce((a, e) => a + e.listenSec, 0), total: window.__dmp.store.stats(evs[0].trackId).listenSec };
  });
  console.log('SESSION ' + JSON.stringify(r));
  expect(r.events).toBeGreaterThanOrEqual(1); // repeat one starts a new session each loop
  expect(r.total).toBeGreaterThan(3);
  expect(Math.abs(r.hist - r.total)).toBeLessThanOrEqual(1);
});
