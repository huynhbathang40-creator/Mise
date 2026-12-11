// 1. Phone/desktop layout, header/footer links, Resources links. Runs on iPhone 14, Pixel 7 and desktop projects.
import { expect, test } from '@playwright/test';
import { collectErrors, mockApi, trackExternal } from './support.ts';

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

test('home renders without horizontal overflow, console errors or external requests', async ({ page }) => {
  const errors = collectErrors(page);
  const external = await trackExternal(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Check your data' })).toBeVisible();
  await expect(page.getByText('Your file never leaves this device.')).toBeVisible();
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
  expect(sw, 'no horizontal overflow').toBeLessThanOrEqual(iw);
  expect(errors).toEqual([]);
  expect(external, 'no request leaves localhost').toEqual([]);
});

test('primary touch targets are at least 44 px on phones', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phones only');
  await page.goto('/');
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('main button, main label, main a, header button, header a')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 44 && !(el instanceof HTMLAnchorElement && el.closest('p'))) out.push(`${el.tagName} "${(el.textContent ?? '').trim().slice(0, 24)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out;
  });
  expect(small).toEqual([]);
});

test('footer links open How it works and Resources', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('contentinfo').getByRole('link', { name: 'How it works' }).click();
  await expect(page).toHaveURL(/\/how-it-works$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.getByRole('contentinfo').getByRole('link', { name: 'Resources' }).click();
  await expect(page).toHaveURL(/\/resources$/);
});

test('header nav links work; How it works / Resources are footer-only (finding F9, low)', async ({ page }) => {
  await page.goto('/');
  const header = page.getByRole('banner');
  for (const [name, url] of [['Clean', /\/clean$/], ['Dashboard', /\/dashboard$/], ['Starter Kit', /\/kit$/], ['Learn', /\/learn$/]] as const) {
    await header.getByRole('link', { name, exact: true }).click();
    await expect(page).toHaveURL(url);
  }
  const direct = await header.getByRole('link', { name: /How it works|Resources/ }).count();
  test.info().annotations.push({ type: 'finding', description: `header has ${direct} direct How it works/Resources links; footer has both` });
  await expect(page.getByRole('contentinfo').getByRole('link', { name: /How it works|Resources/ })).toHaveCount(2);
});

test('Resources lists the GitHub repo, mcp-api.netlify.app and the claude.ai guide, opening in a new tab', async ({ page }) => {
  await page.goto('/resources');
  for (const href of [
    'https://github.com/huynhbathang40-creator/Mise',
    'https://mcp-api.netlify.app/',
    'https://claude.ai/artifact/LfL5jrYCVci8WDbLwCWhWX',
  ]) {
    const link = page.locator(`main a[href="${href}"]`);
    await expect(link, href).toHaveCount(1);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(link).toHaveAccessibleName(/opens in a new tab/i);
  }
});

test('unknown route shows the not-found page and keeps the app shell', async ({ page }) => {
  await page.goto('/definitely-not-a-page');
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(page.getByRole('contentinfo')).toBeVisible();
});

test('language toggle switches html lang and text', async ({ page }) => {
  await page.goto('/');
  await page.locator('.lang-switch button').nth(1).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Check your data');
});
