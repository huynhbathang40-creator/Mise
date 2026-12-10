// Usage: node knowledge/_harness/run-browser.cjs knowledge/<agent>/examples/<file>.mjs
// Runs a browser example module in headless Chromium and prints its JSON result.
const { chromium } = require('playwright');
const path = require('path');
const serve = require('./serve.cjs');
module.exports = async function runBrowser(file) {
  const rel = '/' + path.relative(path.resolve(__dirname, '../..'), path.resolve(file)).split(path.sep).join('/');
  const srv = serve(8787);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.on('pageerror', e => console.error('pageerror:', String(e).slice(0, 300)));
    await page.goto('http://localhost:8787/knowledge/_harness/runner.html?ex=' + encodeURIComponent(rel));
    await page.waitForFunction(() => window.result !== undefined, null, { timeout: 60000 });
    return await page.evaluate(() => window.result);
  } finally { await browser.close(); srv.close(); }
};
if (require.main === module) {
  module.exports(process.argv[2]).then(r => {
    console.log(JSON.stringify(r, null, 2));
    if (r && (r.error || r.pass === false)) process.exit(1);
  });
}
