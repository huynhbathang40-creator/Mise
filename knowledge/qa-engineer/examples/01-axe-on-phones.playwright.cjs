// Playwright "Accessibility testing" (playwright.dev, retrieved 2026-12-10) applied to Mise:
// run axe with WCAG A/AA tags on iPhone 13 and Pixel 7 profiles, assert the good page has
// zero violations and that the bad page is caught, then fingerprint violations the way the
// docs recommend (rule + targets, never the whole violations array).
// Also checks WCAG 2.2 target size (Mise uses Apple's 44x44 pt) with real bounding boxes,
// because axe's target-size rule only enforces the 24x24 AA minimum.
// Run: node knowledge/qa-engineer/examples/01-axe-on-phones.playwright.cjs
const path = require('node:path');
const { chromium, devices } = require('playwright');
const { AxeBuilder } = require('@axe-core/playwright');

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const url = (f) => 'file://' + path.join(__dirname, 'fixtures', f);

function violationFingerprints(results) {
  return results.violations.map((v) => ({ rule: v.id, targets: v.nodes.map((n) => n.target) }));
}

async function smallTargets(page, min = 44) {
  return page.$$eval('button, a[href], input, select, [role=button]', (els, min) =>
    els.map((e) => { const r = e.getBoundingClientRect(); return { el: e.outerHTML.slice(0, 40), w: r.width, h: r.height }; })
      .filter((b) => b.w < min || b.h < min), min);
}

(async () => {
  const browser = await chromium.launch();
  const out = {};
  try {
    for (const name of ['iPhone 13', 'Pixel 7']) {
      const context = await browser.newContext({ ...devices[name] });
      const page = await context.newPage();
      await page.goto(url('upload-good.html'));
      const good = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      const goodSmall = await smallTargets(page);
      await page.goto(url('upload-bad.html'));
      const bad = await new AxeBuilder({ page }).withTags(TAGS).analyze();
      out[name] = {
        goodViolations: good.violations.length,
        goodSmallTargets: goodSmall,
        badRules: violationFingerprints(bad).map((f) => f.rule).sort(),
        badSmallTargets: (await smallTargets(page)).length,
      };
      await context.close();
    }
  } finally { await browser.close(); }
  const must = ['button-name', 'color-contrast', 'html-has-lang', 'image-alt', 'label'];
  out.pass = Object.values(out).every((r) => r.goodViolations === 0 && r.goodSmallTargets.length === 0
    && must.every((m) => r.badRules.includes(m)) && r.badSmallTargets >= 1);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
