// Run: node knowledge/ux-designer-applehig/examples/02-touch-targets-and-undo.playwright.cjs
// On iPhone 13 and Pixel 7: every control is at least 44x44 CSS px, controls don't touch (>= 8 px
// apart, HIG asks ~12 pt around bezeled controls: we check the gap between neighbours), the page reflows at
// 200% text without horizontal scrolling, delete has an Undo that restores the item and focus, the
// notice is not auto-dismissed, and it is announced (role=status).
const { chromium, devices } = require('playwright');
const assert = require('node:assert/strict');
const serve = require('../../_harness/serve.cjs');

(async () => {
  const srv = serve(8794);
  const browser = await chromium.launch();
  try {
    for (const name of ['iPhone 13', 'Pixel 7']) {
      const ctx = await browser.newContext({ ...devices[name] });
      const page = await ctx.newPage();
      await page.goto('http://localhost:8794/knowledge/ux-designer-applehig/examples/fixtures/recipe-screen.html');
      const boxes = await page.$$eval('button:not([hidden] *)', (bs) => bs.filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().toJSON()));
      for (const b of boxes) assert.ok(b.width >= 44 && b.height >= 44, `${name}: target ${b.width}x${b.height}`);
      const sorted = boxes.sort((a, b) => a.top - b.top);
      for (let i = 1; i < sorted.length; i++) assert.ok(sorted[i].top - sorted[i - 1].bottom >= 8, `${name}: controls too close`);

      // 200% text (HIG Accessibility): root font-size doubled must not cause horizontal scrolling.
      await page.addStyleTag({ content: ':root{font-size:200%}' });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      assert.ok(overflow <= 0, `${name}: horizontal scroll at 200% text (${overflow}px)`);
      await page.addStyleTag({ content: ':root{font-size:100%}' });

      // Delete → Undo restores the step and puts focus back on it.
      await page.getByRole('button', { name: 'Xoá bước: Xoá 12 dòng trùng lặp' }).tap();
      assert.equal(await page.locator('#steps li').count(), 1);
      await assert.doesNotReject(page.getByRole('status').waitFor());
      assert.equal(await page.evaluate(() => document.activeElement.id), 'undo', 'focus moves to Undo');
      await page.waitForTimeout(6000);   // longer than a typical 4-5 s toast: it must still be there
      assert.equal(await page.getByRole('status').isVisible(), true, 'notice must not auto-dismiss');
      await page.getByRole('button', { name: 'Hoàn tác' }).tap();
      assert.equal(await page.locator('#steps li').count(), 2);
      assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Xoá bước: Xoá 12 dòng trùng lặp');
      console.log(`  ${name}: ${boxes.length} targets >= 44px, no overflow at 200% text, undo restores item and focus`);
      await ctx.close();
    }
    console.log('PASS');
  } finally { await browser.close(); srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
