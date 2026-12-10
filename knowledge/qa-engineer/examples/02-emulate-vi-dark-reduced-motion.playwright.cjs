// Playwright "Emulation" (playwright.dev, retrieved 2026-12-10): locale, timezoneId,
// colorScheme, reducedMotion and offline are context options. This checks that Mise-style
// code formats numbers/dates for vi-VN, follows dark mode and turns animation off.
// Note from the docs: locale/timezone affect the BROWSER only, not the Node test runner (use TZ).
// Run: node knowledge/qa-engineer/examples/02-emulate-vi-dark-reduced-motion.playwright.cjs
const { chromium, devices } = require('playwright');

const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8">
<style>
  :root { color-scheme: light dark; --bg: #fff; }
  @media (prefers-color-scheme: dark) { :root { --bg: #000; } }
  body { background: var(--bg); }
  .card { transition: transform 300ms; }
  @media (prefers-reduced-motion: reduce) { .card { transition: none; } }
</style></head><body><div class="card" id="c">x</div></body></html>`;

(async () => {
  const browser = await chromium.launch();
  const context = await browser.newContext({
    ...devices['iPhone 13'],
    locale: 'vi-VN',
    timezoneId: 'Asia/Ho_Chi_Minh',
    colorScheme: 'dark',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  await page.setContent(html);
  const r = await page.evaluate(() => ({
    lang: navigator.language,
    number: new Intl.NumberFormat(undefined).format(1234567.891),
    vnd: new Intl.NumberFormat(undefined, { style: 'currency', currency: 'VND' }).format(2690000),
    date: new Intl.DateTimeFormat(undefined, { dateStyle: 'short', timeZone: undefined }).format(new Date(Date.UTC(2026, 0, 31, 20))),
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    dark: matchMedia('(prefers-color-scheme: dark)').matches,
    bg: getComputedStyle(document.body).backgroundColor,
    reduced: matchMedia('(prefers-reduced-motion: reduce)').matches,
    transition: getComputedStyle(document.getElementById('c')).transitionDuration,
  }));
  await browser.close();
  // 2026-01-31 20:00 UTC is already 1 Feb in Ho Chi Minh City (UTC+7)
  r.pass = r.lang === 'vi-VN' && r.number === '1.234.567,891' && /^2\.690\.000\s?₫$/.test(r.vnd)
    && r.date === '1/2/26'
    // Chromium (ICU) resolves Asia/Ho_Chi_Minh to its legacy alias Asia/Saigon: never assert the
    // exact zone string, accept both.
    && ['Asia/Ho_Chi_Minh', 'Asia/Saigon'].includes(r.tz)
    && r.dark && r.bg === 'rgb(0, 0, 0)' && r.reduced && r.transition === '0s';
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
