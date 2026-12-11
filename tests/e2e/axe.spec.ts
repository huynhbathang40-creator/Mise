// 5. axe (WCAG 2.2 A/AA) on every main route and the main states, EN and VI. Zero serious/critical violations expected.
import { expect, test, type Page } from '@playwright/test';
import { DEMO_CSV, axeScan, mockApi, setLocale } from './support.ts';

// Known finding F4: the EN/VI buttons have aria-label "English"/"Tiếng Việt" but visible text "EN"/"VI" (WCAG 2.5.3,
// axe label-content-name-mismatch, serious, on every route). It is asserted once in its own test below and ignored in the
// per-route scans so they can still catch NEW problems.
test('F4: language buttons: accessible name contains the visible text (2.5.3)', async ({ page }, testInfo) => {
  await page.goto('/');
  expect(await axeScan(page, testInfo, 'lang-switch', { only: '.lang-switch' })).toEqual([]);
});

const STATIC_ROUTES = ['/', '/clean', '/dashboard', '/kit', '/learn', '/how-it-works', '/resources', '/nope-404', '/account/log-in', '/account/sign-up', '/account/forgot'];

for (const lang of ['en', 'vi'] as const) {
  test.describe(`axe ${lang}`, () => {
    test.beforeEach(async ({ page }) => {
      await mockApi(page);
      await page.addInitScript((l) => localStorage.setItem('mise.locale', l), lang);
    });

    for (const route of STATIC_ROUTES) {
      test(`route ${route}`, async ({ page }, testInfo) => {
        await page.goto(route);
        await setLocaleIfNeeded(page, lang);
        await page.locator('main').waitFor();
        await page.waitForTimeout(400);
        expect(await axeScan(page, testInfo, `${lang}${route.replaceAll('/', '_')}`)).toEqual([]);
      });
    }

    test('states: score, date sheet, clean preview, dashboard, kit', async ({ page }, testInfo) => {
      test.setTimeout(180_000);
      await page.goto('/');
      await setLocaleIfNeeded(page, lang);
      await page.setInputFiles('input[type=file]', DEMO_CSV);
      await page.locator('main').getByRole('button').nth(1).waitFor();
      await page.waitForTimeout(800);
      const found: string[] = [];
      found.push(...(await axeScan(page, testInfo, `${lang}-score`)).map((x) => `score: ${x}`));
      await page.locator('main button:has-text("›"), main button').filter({ hasText: /date|ngày/i }).first().click();
      await page.getByRole('dialog').waitFor();
      found.push(...(await axeScan(page, testInfo, `${lang}-date-sheet`)).map((x) => `date-sheet: ${x}`));
      await page.getByRole('radio').first().check();
      await page.getByRole('dialog').getByRole('button').last().click();
      await page.waitForURL('**/clean');
      await page.locator('table').first().waitFor();
      found.push(...(await axeScan(page, testInfo, `${lang}-clean`)).map((x) => `clean: ${x}`));
      await page.locator('main .btn-primary, main button').filter({ hasText: /Apply|Áp dụng/ }).last().click();
      await page.waitForURL('**/dashboard');
      await page.locator('[role=status]').filter({ hasText: /Insights|Nhận định/ }).first().waitFor({ timeout: 30_000 }).catch(() => undefined);
      await page.waitForTimeout(1500);
      found.push(...(await axeScan(page, testInfo, `${lang}-dashboard`)).map((x) => `dashboard: ${x}`));
      await page.locator('header a[href="/kit"]').first().dispatchEvent('click');
      await page.waitForURL('**/kit');
      await page.locator('h2').first().waitFor({ timeout: 60_000 });
      await page.waitForTimeout(1500);
      found.push(...(await axeScan(page, testInfo, `${lang}-kit`)).map((x) => `kit: ${x}`));
      expect(found).toEqual([]);
    });
  });
}

async function setLocaleIfNeeded(page: Page, lang: 'en' | 'vi') {
  if ((await page.locator('html').getAttribute('lang')) !== lang) await setLocale(page, lang);
}
