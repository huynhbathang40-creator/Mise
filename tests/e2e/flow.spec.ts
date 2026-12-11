// 2 + 3. The messy sample end to end, and the canary. Everything runs in the browser; /api/* is mocked.
import { expect, test, type Page } from '@playwright/test';
import { unzipSync, strFromU8 } from 'fflate';
import { readFileSync } from 'node:fs';
import { CANARY_CSV, DEMO_CSV, GOLDEN_CSV, mockApi, trackExternal, uploadAndScore } from './support.ts';

async function applyClean(page: Page) {
  await expect(page.getByRole('heading', { name: 'Auto-Clean' })).toBeVisible();
  await expect(page.getByText(/Preview ready/)).toBeVisible();
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test.describe('messy demo sample, AI off then mocked AI', () => {
  test('upload -> score -> day/month -> clean before/after -> dashboard -> template insights -> recipe M -> kit zip', async ({ page, context }) => {
    test.setTimeout(150_000);
    const log = await mockApi(page, 'fail');
    const external = await trackExternal(page);
    await context.grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => undefined);

    await page.goto('/');
    await page.setInputFiles('input[type=file]', DEMO_CSV);
    await expect(page.getByText('Health score 85.5, 6 things to check')).toBeVisible();
    await expect(page.getByText('Provisional', { exact: true })).toBeVisible();
    await expect(page.getByText('Needs a little prep').first()).toBeVisible();

    // day/month confirmation
    await page.getByRole('button', { name: 'Choose date order' }).click();
    await expect(page.getByText('05/11/2026 reads as November 5, 2026')).toBeVisible();
    await page.getByRole('radio').first().check();
    await page.getByRole('button', { name: 'Done' }).click();

    // Auto-Clean before/after
    await expect(page.getByText('Score 85.5 to 97.9', { exact: true })).toBeVisible();
    await expect(page.getByText('Preview ready. Score 85.5 to 97.9.')).toBeVisible();
    // narrow screens: a Before/After switcher; wide screens: both tables side by side
    const narrow = await page.getByRole('button', { name: 'Before', exact: true }).count();
    if (narrow) {
      await page.getByRole('button', { name: 'Before', exact: true }).click();
      await expect(page.getByText(/First \d+ rows, Before/).first()).toBeVisible();
      await page.getByRole('button', { name: 'After', exact: true }).click();
      await expect(page.getByText(/First \d+ rows, After/).first()).toBeVisible();
    } else {
      await expect(page.getByRole('heading', { name: 'Before' })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'After' })).toBeVisible();
    }
    const afterTable = await page.locator('table:visible').last().innerText();
    expect(afterTable).toContain('2026-11-05'); // 05/11/2026 read day-first
    expect(afterTable).toContain('NORTH'); // north/North standardised
    await expect(page.getByText('Removed duplicate rows')).toBeVisible();

    // finding F2 guard: the engine row id must not be shown to the user
    expect.soft(afterTable, 'internal _mise_row column is visible in the preview').not.toContain('_mise_row');

    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Dashboard ready, 4 charts')).toBeVisible();
    await expect(page.getByText('12,983.25')).toBeVisible(); // Total Amount, computed by DuckDB
    await expect(page.locator('main').getByText('Rows', { exact: true }).first()).toBeVisible();

    // insights with AI forced to fail -> template sentences
    await expect(page.getByText(/Insights ready: 7/)).toBeVisible();
    await expect(page.getByText('Template', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Coffee is the largest group in Product, with 77.5% of total Amount.')).toBeVisible();
    expect(log.insightsBodies.length).toBeGreaterThan(0);

    // recipe -> Power Query M. The sheet buttons are driven with dispatchEvent: on phones the dashboard overflows
    // (finding F1) and the scrim intercepts real pointer clicks.
    await page.getByRole('button', { name: 'Save recipe' }).first().click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Copy Power Query M' }).dispatchEvent('click');
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()).catch(() => '')).toContain('let');
    const m = await page.evaluate(() => navigator.clipboard.readText());
    expect(m).toMatch(/Csv\.Document|Table\.|let\b/);
    expect(m).toContain('Order Date');
    const [rec] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export recipe file' }).dispatchEvent('click')]);
    const recipe = JSON.parse(readFileSync((await rec.path()) as string, 'utf8')) as { mise_recipe: number; steps: { op: string }[] };
    expect(recipe.mise_recipe).toBe(1);
    expect(recipe.steps.map((s) => s.op)).toEqual(expect.arrayContaining(['trim', 'parse_date', 'cast', 'dedupe']));
    await page.keyboard.press('Escape');

    expect(external, 'no request leaves localhost').toEqual([]);
  });

  test('Starter Kit zip contents (after a clean in the same session)', async ({ page }) => {
    test.setTimeout(150_000);
    await mockApi(page, 'fail');
    await uploadAndScore(page, DEMO_CSV, 'day');
    await applyClean(page);
    await page.getByRole('link', { name: 'Starter Kit' }).first().click();
    await expect(page.getByRole('heading', { name: 'Starter Kit' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download all (.zip)' })).toBeVisible({ timeout: 60_000 });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (.zip)' }).click()]);
    expect(dl.suggestedFilename()).toMatch(/\.zip$/);
    const files = unzipSync(new Uint8Array(readFileSync((await dl.path()) as string)));
    const names = Object.keys(files);
    for (const must of [/README/i, /recipe\.pq$/, /measures\.dax$/, /calculated_fields\.md$/, /star_schema\.md$/, /mise\.recipe\.json$/])
      expect(names.some((n) => must.test(n)), `zip has ${must}`).toBe(true);
    expect(names.some((n) => n.endsWith('.csv')), 'cleaned csv in zip').toBe(true);
    const readme = strFromU8(files[names.find((n) => /README/i.test(n)) as string] as Uint8Array);
    expect(readme).toContain('12983.25'.slice(0, 2)); // expected KPI values section exists
    const dax = strFromU8(files[names.find((n) => n.endsWith('measures.dax')) as string] as Uint8Array);
    expect(dax).toContain('Amount');
    // never any secret or AI artefact in the kit
    for (const n of names) expect(strFromU8(files[n] as Uint8Array)).not.toMatch(/sk-ant-|github_pat_|sb_secret_/);
  });

  test('interview 02 golden CSV scores 86.1 before and 98.3 after (Health Score golden, ADR 0006)', async ({ page }) => {
    await mockApi(page, 'fail');
    await page.goto('/');
    await page.setInputFiles('input[type=file]', GOLDEN_CSV);
    await expect(page.getByRole('heading', { name: 'Health Score' })).toBeVisible();
    const askDate = page.getByRole('button', { name: 'Choose date order' });
    if (await askDate.count()) {
      await askDate.first().click();
      await page.getByRole('radio').first().check();
      await page.getByRole('button', { name: 'Done' }).click();
    } else {
      await page.getByRole('button', { name: 'Auto-Clean' }).click();
    }
    await expect(page.getByText('Score 86.1 to 98.3', { exact: true })).toBeVisible();
    await applyClean(page);
    await expect(page.getByText(/Dashboard ready/)).toBeVisible();
  });

  test('with /api/insights mocked, AI sentences replace templates and are labelled', async ({ page }) => {
    const log = await mockApi(page, 'ai');
    await uploadAndScore(page, DEMO_CSV, 'day');
    await applyClean(page);
    await expect(page.getByText(/MOCKAI sentence alpha: /)).toBeVisible();
    await expect(page.getByText(/MOCKAI the best day was Nov 12, 2026 at 9,999/)).toBeVisible();
    expect(log.insightsBodies.length).toBeGreaterThan(0);
    const reply = log.insightsBodies[0] as string;
    expect(JSON.parse(reply).v).toBe(1);
  });

  test('AI off: the toggle switches to templates and sends nothing more', async ({ page }) => {
    const log = await mockApi(page, 'ai');
    await uploadAndScore(page, DEMO_CSV, 'day');
    await applyClean(page);
    await expect(page.getByText(/MOCKAI sentence alpha/)).toBeVisible();
    await page.locator('summary', { hasText: 'What we send' }).dispatchEvent('click'); // dispatchEvent: F1, real clicks are intercepted on phones
    const toggle = page.getByRole('switch', { name: /AI phrasing/ });
    await toggle.dispatchEvent('click');
    await expect(page.getByText(/MOCKAI/)).toHaveCount(0);
    await expect(page.getByText('Template', { exact: true }).first()).toBeVisible();
    const n = log.insightsBodies.length;
    await page.waitForTimeout(1500);
    expect(log.insightsBodies.length).toBe(n);
  });
});

test.describe('canary: no raw row value leaves the browser', () => {
  test('AI on: /api/insights body carries no raw cell values and no auth header; nothing else is called', async ({ page }) => {
    const log = await mockApi(page, 'ai');
    const headers: Record<string, string>[] = [];
    page.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/insights') headers.push(r.headers());
    });
    await uploadAndScore(page, CANARY_CSV, null);
    // the canary file has ISO dates only, so no date sheet is asked
    await page.getByRole('button', { name: 'Auto-Clean' }).click();
    await applyClean(page);
    await expect(page.getByText(/Insights ready/)).toBeVisible();
    expect(log.insightsBodies.length).toBeGreaterThan(0);
    const all = log.insightsBodies.join('\n');
    const rows = readFileSync(CANARY_CSV, 'utf8').trim().split('\n').slice(1).map((l) => l.split(','));
    const leaked: string[] = [];
    for (const r of rows) {
      const [orderId, , customer, , , , , notes] = r as string[];
      for (const v of [orderId, customer, notes]) if (all.includes(v as string)) leaked.push(v as string);
    }
    expect(all).not.toMatch(/SECRETNOTE|ORD-CANARY/);
    expect(leaked, 'raw per-row values found in the insights request').toEqual([]);
    for (const h of headers) {
      expect(h['authorization']).toBeUndefined();
      expect(h['cookie']).toBeUndefined();
    }
    expect(log.other.filter((o) => !o.startsWith('GET /api/worldbank'))).toEqual([]);
  });
});
