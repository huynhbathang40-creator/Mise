// Run: node knowledge/frontend-engineer/examples/01-worker-rpc.playwright.cjs
// Proves: ArrayBuffer is transferred (sender byteLength -> 0), replies match requests by id even when
// several are in flight, errors cross as {name, message}, unknown methods (even "__proto__") are refused.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const serve = require('../../_harness/serve.cjs');
(async () => {
  const srv = serve(8791);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto('http://localhost:8791/knowledge/frontend-engineer/examples/worker-rpc/index.html');
    const r = await page.evaluate(() => window.run());
    assert.equal(r.before, 24);
    assert.equal(r.afterSend, 0, 'buffer must be detached after transfer');
    assert.equal(r.threw, true, 'using a detached buffer throws (MDN: Transferable objects)');
    assert.deepEqual(r.result, { name: 'x.csv', rows: 3, cols: 3, receivedBytes: 24 });
    assert.deepEqual(r.parallel, [1, 2, 3]);
    assert.deepEqual(r.err, { name: 'TypeError', message: 'Unsupported file type' });
    assert.equal(r.unknown, 'Unknown method __proto__');
    assert.equal(r.pending, 0);
    console.log('PASS: transfer detaches the buffer, 3 parallel calls matched by id, errors and unknown methods handled');
  } finally { await browser.close(); srv.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
