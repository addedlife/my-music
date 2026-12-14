import { test, expect } from '@playwright/test';

const bg = (page, sel) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
const clear = (c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent';

test.describe('touch', () => {
  test.use({ viewport: { width: 756, height: 1020 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  test('no row is highlighted with nothing playing; the playing song has no bar; a tap leaves no sticky hover after scrolling', async ({ page }) => {
    await page.goto('/?demo=1');
    await expect(page.getByTestId('track-row').first()).toBeVisible();
    const rows = page.getByTestId('track-row');
    for (let i = 0; i < 6; i++) expect(clear(await rows.nth(i).evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(true);
    await rows.nth(2).locator('.row-art').tap();
    await expect(page.locator('.row.current')).toHaveCount(1);
    await page.waitForTimeout(500);
    expect(clear(await bg(page, '.row.current'))).toBe(true);                       // no bar behind the now-playing song
    await expect(page.locator('.row.current .eq')).toHaveCount(1);                  // its playing indicator marks it
    // scroll: nothing stays highlighted, and no row picks up a hover
    const sc = page.getByTestId('view-scroller');
    for (const top of [120, 300, 520, 200]) {
      await sc.evaluate((e, t) => { e.scrollTop = t; }, top);
      await page.waitForTimeout(150);
      const bgs = await page.locator('.row').evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
      expect(bgs.every(clear), 'scrollTop ' + top + ': ' + bgs.join(',')).toBe(true);
    }
  });
});

test('desktop: hover highlights only while the pointer is over a row, the playing song has no bar', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'needs a mouse');
  await page.goto('/?demo=1');
  await expect(page.getByTestId('track-row').first()).toBeVisible();
  const rows = page.getByTestId('track-row');
  await rows.nth(3).locator('.row-art').click();
  await expect(page.locator('.row.current')).toHaveCount(1);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(300);
  expect(clear(await bg(page, '.row.current'))).toBe(true);
  await rows.nth(5).hover();
  await page.waitForTimeout(250);
  expect(clear(await bg(page, '[data-testid=track-row] >> nth=5'))).toBe(false);
  await page.mouse.move(5, 5);
  await page.waitForTimeout(250);
  expect(clear(await bg(page, '[data-testid=track-row] >> nth=5'))).toBe(true);
});
