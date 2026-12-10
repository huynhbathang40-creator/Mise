// Prove Mise's CSP (knowledge/netlify-engineer/examples/03-netlify.toml) with a real browser:
//  1) DuckDB-WASM boots and runs SQL under script-src 'self' 'wasm-unsafe-eval' + worker-src 'self'
//  2) the same page FAILS without 'wasm-unsafe-eval' (negative control: the directive is needed)
//  3) fetch() to another origin is blocked by connect-src 'self' (files can't be exfiltrated)
//  4) an injected inline <script> does not run
// The only test-only addition is a sha256 hash for the harness import map (a Vite build has none).
// Run: node knowledge/security-privacy-expert/examples/01-csp-allows-duckdb-blocks-exfil.playwright.cjs
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const serve = require('../../_harness/serve.cjs');

const html = fs.readFileSync(path.join(__dirname, 'csp-page/index.html'), 'utf8');
const importmap = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
const mapHash = `'sha256-${crypto.createHash('sha256').update(importmap).digest('base64')}'`;

const MISE_CSP = (scriptSrc) => [
  "default-src 'self'", `script-src ${scriptSrc} ${mapHash}`, "worker-src 'self' blob:", "connect-src 'self'",
  "img-src 'self' data: blob:", "style-src 'self' 'unsafe-inline'", "object-src 'none'", "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

async function run(csp, port) {
  const srv = serve(port, { 'content-security-policy': csp });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/knowledge/security-privacy-expert/examples/csp-page/index.html`);
    await page.waitForFunction(() => window.result !== undefined, null, { timeout: 40000 });
    const injected = await page.evaluate(() => {
      const s = document.createElement('script'); s.textContent = 'window.pwned = true'; document.body.append(s);
      return window.pwned === true;
    });
    return { ...(await page.evaluate(() => window.result)), injectedInlineRan: injected,
      violations: await page.evaluate(() => window.cspViolations) };
  } finally { await browser.close(); srv.close(); }
}

(async () => {
  const strict = await run(MISE_CSP("'self' 'wasm-unsafe-eval'"), 8791);
  const noWasm = await run(MISE_CSP("'self'"), 8792);
  const pass = strict.ok === true && strict.answer === 42 && strict.exfil === 'blocked'
    && strict.injectedInlineRan === false
    && noWasm.ok === false;
  console.log(JSON.stringify({ strict, noWasm, pass }, null, 2));
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
