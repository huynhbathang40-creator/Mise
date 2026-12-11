// 6. Service worker + the 34 MB DuckDB .wasm. Reported issue: with the SW active, the first load of the wasm failed
// ("WebAssembly compilation aborted"). These tests guard both orders: upload while the SW is still installing, and
// upload after the SW controls the page (wasm served from the precache). In this environment (Chromium 1243, headless,
// vite preview, also behind a throttling proxy and with gzip + Content-Length) the failure did NOT reproduce, see docs/09.
import { expect, test } from '@playwright/test';
import { DEMO_CSV, collectErrors, mockApi } from './support.ts';

test.use({ serviceWorkers: 'allow' });

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test('first load: upload immediately while the SW is installing -> engine starts, no wasm error', async ({ page }) => {
  const errors = collectErrors(page);
  const consoleErrors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));
  await page.goto('/');
  await page.setInputFiles('input[type=file]', DEMO_CSV);
  await expect(page.getByText('Health score 85.5, 6 things to check')).toBeVisible({ timeout: 60_000 });
  expect(errors.concat(consoleErrors).filter((e) => /wasm|WebAssembly|compilation/i.test(e))).toEqual([]);
});

test('second load: SW controls the page and serves the wasm from the precache', async ({ page }) => {
  const wasm: { fromSW: boolean; status: number; type: string }[] = [];
  page.on('response', (r) => {
    if (r.url().endsWith('.wasm')) wasm.push({ fromSW: r.fromServiceWorker(), status: r.status(), type: r.headers()['content-type'] ?? '' });
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null || false), { timeout: 30_000 }).toBe(true).catch(async () => {
    await page.reload(); // clientsClaim should make this unnecessary; reload so the check below is meaningful
  });
  await page.reload();
  await page.setInputFiles('input[type=file]', DEMO_CSV);
  await expect(page.getByText('Health score 85.5, 6 things to check')).toBeVisible({ timeout: 60_000 });
  expect(wasm.length).toBeGreaterThan(0);
  expect(wasm.every((w) => w.status === 200 && w.type === 'application/wasm')).toBe(true);
  expect(wasm.some((w) => w.fromSW), 'wasm should come from the precache on a controlled page').toBe(true);
});

test('offline after install: the app loads and the demo file still scores', async ({ page, context }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).length)).toBeGreaterThan(0);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Check your data' })).toBeVisible();
  await page.setInputFiles('input[type=file]', DEMO_CSV);
  await expect(page.getByText('Health score 85.5, 6 things to check')).toBeVisible({ timeout: 60_000 });
});

test('Cache Storage holds no /auth, /agents or non-worldbank /api entries', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  const urls = await page.evaluate(async () => {
    const out: string[] = [];
    for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) out.push(new URL(r.url).pathname);
    return out;
  });
  expect(urls.length).toBeGreaterThan(10);
  expect(urls.filter((u) => /^\/(auth|agents|account)/.test(u) || (u.startsWith('/api/') && !u.startsWith('/api/worldbank')))).toEqual([]);
  expect(urls.some((u) => u.endsWith('.wasm')), 'the DuckDB wasm is precached').toBe(true);
});

test('bundle selection picks eh on this phone profile: only eh wasm and worker are requested, never mvp', async ({ page }, testInfo) => {
  const urls: string[] = [];
  page.on('request', (r) => /duckdb.*\.(wasm|js)/.test(r.url()) && urls.push(r.url()));
  await page.goto('/');
  await page.setInputFiles('input[type=file]', DEMO_CSV);
  await expect(page.getByText('Health score 85.5, 6 things to check')).toBeVisible({ timeout: 60_000 });
  expect(urls.some((u) => /duckdb-eh.*\.wasm/.test(u)), `${testInfo.project.name}: eh wasm requested`).toBe(true);
  expect(urls.filter((u) => /mvp/.test(u))).toEqual([]);
});
