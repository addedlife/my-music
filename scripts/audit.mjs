// Layout audit: tap targets, overflow, console errors (demo data only).
import { chromium } from '@playwright/test';
const base = process.argv[2] || 'http://127.0.0.1:4175/';
const sizes = [['desktop', { width: 1280, height: 800 }, false], ['ipad', { width: 768, height: 1024 }, true], ['phone', { width: 390, height: 844 }, true]];
const b = await chromium.launch({ channel: 'chrome', args: ['--autoplay-policy=no-user-gesture-required'] });
const audit = async (p, label) => {
  const r = await p.evaluate(() => {
    const out = { small: [], overflow: [] };
    const vw = innerWidth;
    for (const el of document.querySelectorAll('button, [role=radio], input, select, label.btn, a')) {
      const rc = el.getBoundingClientRect();
      if (!rc.width || !rc.height) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      if (rc.bottom < 0 || rc.top > innerHeight) continue;
      if (rc.width < 40 || rc.height < 40) out.small.push((el.dataset.testid || el.getAttribute('aria-label') || el.className || el.tagName).toString().slice(0, 30) + ' ' + Math.round(rc.width) + 'x' + Math.round(rc.height));
      if (rc.right > vw + 1) out.overflow.push((el.dataset.testid || el.className).toString().slice(0, 30) + ' right=' + Math.round(rc.right));
    }
    const d = document.documentElement; if (d.scrollWidth > vw + 1) out.overflow.push('document ' + d.scrollWidth);
    return out;
  });
  const uniq = [...new Set(r.small)];
  console.log('[' + label + '] small(' + uniq.length + '): ' + uniq.slice(0, 18).join(' | '));
  if (r.overflow.length) console.log('[' + label + '] OVERFLOW: ' + [...new Set(r.overflow)].join(' | '));
};
for (const [name, vp, touch] of sizes) {
  const ctx = await b.newContext({ viewport: vp, hasTouch: touch, isMobile: name === 'phone' });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto(base + '?demo=1'); await p.waitForSelector('[data-testid=track-row]');
  await audit(p, name + ' library');
  await p.locator('[data-testid=track-row]').first().locator('.row-meta').click(); await p.waitForTimeout(500);
  await audit(p, name + ' library+mini');
  await p.getByTestId('mini-open').click(); await p.waitForTimeout(600);
  await audit(p, name + ' nowplaying');
  await p.screenshot({ path: '/tmp/audit-' + name + '-np.png' });
  await p.getByTestId('sheet-close').click(); await p.waitForTimeout(400);
  for (const t of ['playlists', 'metrics', 'offline']) { await p.getByTestId('tab-' + t).click(); await p.waitForTimeout(400); await audit(p, name + ' ' + t); }
  await p.getByTestId('tab-library').click(); await p.waitForTimeout(300);
  await p.screenshot({ path: '/tmp/audit-' + name + '-lib.png' });
  console.log('[' + name + '] errors: ' + JSON.stringify(errs));
  await ctx.close();
}
await b.close();
