// Shared helpers for the E2E suite. Owner: qa-engineer.
import { expect, type Page, type TestInfo } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../..');
export const DEMO_CSV = resolve(ROOT, 'public/samples/sales-messy-demo.csv');
export const GOLDEN_CSV = resolve(ROOT, 'tests/golden/sales_messy/input.csv');
export const CANARY_CSV = resolve(ROOT, 'tests/fixtures/canary-sales.csv');

/** Facts the Insights Function would phrase. `value` etc. are placeholders: sentences carry no digits. */
export const AI_REPLY = {
  insights: [
    { id: 'i1', en: 'MOCKAI sentence alpha: {{period}} moved by {{change}}.', vi: 'MOCKAI câu một: {{period}} đổi {{change}}.' },
    { id: 'i3', en: 'MOCKAI the best day was {{period}} at {{value}}.', vi: 'MOCKAI ngày tốt nhất là {{period}} với {{value}}.' },
  ],
};

export interface ApiLog {
  insightsBodies: string[];
  other: string[];
}

/** Mocks every /api/* call (vite preview serves no Functions). Returns a log of what was sent. */
export async function mockApi(page: Page, insights: 'ai' | 'fail' = 'fail'): Promise<ApiLog> {
  const log: ApiLog = { insightsBodies: [], other: [] };
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.pathname === '/api/insights') {
      log.insightsBodies.push(req.postData() ?? '');
      if (insights === 'ai') return route.fulfill({ json: AI_REPLY });
      return route.fulfill({ status: 503, json: { error: 'unavailable' } });
    }
    log.other.push(`${req.method()} ${url.pathname}`);
    return route.fulfill({ status: 503, json: { error: 'unavailable' } });
  });
  return log;
}

/** Block any request that leaves localhost (the privacy promise: nothing else is contacted). */
export async function trackExternal(page: Page): Promise<string[]> {
  const external: string[] = [];
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!['localhost', '127.0.0.1'].includes(u.hostname) && u.protocol.startsWith('http')) external.push(r.url());
  });
  return external;
}

export function collectErrors(page: Page): string[] {
  const errs: string[] = [];
  page.on('pageerror', (e) => errs.push(e.message));
  return errs;
}

/** Upload, answer the date-order sheet (day first) if it is asked, wait for the score. */
export async function uploadAndScore(page: Page, file: string, order: 'day' | 'month' | null = 'day') {
  await page.goto('/');
  await page.setInputFiles('input[type=file]', file);
  await expect(page.getByRole('heading', { name: 'Health Score' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pick another file' })).toBeVisible();
  if (order) {
    await page.getByRole('button', { name: 'Choose date order' }).first().click();
    await page.getByRole('radio').nth(order === 'day' ? 0 : 1).check();
    await page.getByRole('button', { name: 'Done' }).click();
  }
}

export async function axeScan(page: Page, testInfo: TestInfo, label: string, opts: { only?: string } = {}) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']);
  if (opts.only) builder = builder.include(opts.only);
  else builder = builder.exclude('.lang-switch'); // F4 is asserted in axe.spec.ts, see there
  const results = await builder.analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  await testInfo.attach(`axe-${label}`, { body: JSON.stringify(results.violations.map((v) => ({ id: v.id, impact: v.impact, targets: v.nodes.map((n) => n.target) })), null, 2), contentType: 'application/json' });
  return bad.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' | ')}`);
}

export async function setLocale(page: Page, lang: 'en' | 'vi') {
  await page.locator('.lang-switch button').nth(lang === 'vi' ? 1 : 0).click();
  await expect(page.locator('html')).toHaveAttribute('lang', lang);
}
