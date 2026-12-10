// Run: node knowledge/ui-designer-appleliquid-glass/examples/02-glass-fallbacks.playwright.cjs
// Checks on an emulated iPhone 13: glass only on the tab bar (not the content layer), solid fallback
// under reduced transparency (via CDP; Playwright's emulateMedia has no option for it) and increased
// contrast, dark mode tokens, no transition under reduced motion, 44 pt targets, 11 pt minimum text,
// and Vietnamese text not clipped (line box taller than the glyphs).
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const serve = require('../../_harness/serve.cjs');

(async () => {
  const srv = serve(8792);
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await ctx.newPage();
    await page.goto('http://localhost:8792/knowledge/ui-designer-appleliquid-glass/examples/glass-page/index.html');
    const read = () => page.evaluate(() => {
      const s = (sel) => getComputedStyle(document.querySelector(sel));
      const tab = s('.tabbar');
      const links = [...document.querySelectorAll('.tabbar a')].map((a) => a.getBoundingClientRect());
      const p = document.querySelector('.card p'); const r = document.createRange(); r.selectNodeContents(p);
      const lines = [...r.getClientRects()];
      return { tabFilter: tab.backdropFilter, tabBg: tab.backgroundColor, cardFilter: s('.card').backdropFilter,
        transition: tab.transitionDuration, minTarget: Math.min(...links.map((b) => Math.min(b.width, b.height))),
        fontSizes: [...document.querySelectorAll('body *')].map((e) => parseFloat(getComputedStyle(e).fontSize)),
        bodyBg: s('body').backgroundColor, lineHeight: parseFloat(s('.card p').lineHeight),
        glyphHeight: Math.max(...lines.map((l) => l.height)) };
    });
    const base = await read();
    assert.match(base.tabFilter, /blur\(20px\)/);
    assert.equal(base.cardFilter, 'none', 'no glass in the content layer');
    assert.equal(base.tabBg, 'rgba(255, 255, 255, 0.85)');
    assert.ok(base.minTarget >= 44, `targets ${base.minTarget}px`);
    assert.ok(Math.min(...base.fontSizes) >= 11, 'nothing below 11 pt');
    assert.ok(base.lineHeight >= base.glyphHeight, `line ${base.lineHeight} < glyphs ${base.glyphHeight}: diacritics clipped`);

    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }] });
    const rt = await read();
    assert.equal(rt.tabFilter, 'none'); assert.equal(rt.tabBg, 'rgb(255, 255, 255)');
    await cdp.send('Emulation.setEmulatedMedia', { features: [] });

    await page.emulateMedia({ contrast: 'more' });
    const hc = await read();
    assert.equal(hc.tabFilter, 'none');
    await page.emulateMedia({ contrast: 'no-preference', colorScheme: 'dark', reducedMotion: 'reduce' });
    const dk = await read();
    assert.equal(dk.bodyBg, 'rgb(0, 0, 0)'); assert.equal(dk.tabBg, 'rgba(28, 28, 30, 0.85)'); assert.equal(dk.transition, '0s');
    console.log(`PASS: glass on tab bar only; solid under reduced transparency and increased contrast; dark tokens; ` +
      `targets ${base.minTarget}px; min font ${Math.min(...base.fontSizes)}px; vi line ${base.lineHeight}px >= glyphs ${base.glyphHeight}px`);
  } finally { await browser.close(); srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
