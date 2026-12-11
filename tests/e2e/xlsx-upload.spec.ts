// XLSX upload end to end (docs/08 checklist 12, H3): the workbook is parsed in its own throw-away worker spawned by the
// engine worker. Fixture: tests/fixtures/small-sales.xlsx (added by data-profiling-engineer; qa-engineer owns the folder).
import { expect, test } from '@playwright/test';
import { resolve } from 'node:path';
import { mockApi } from './support.ts';

const XLSX_FILE = resolve(import.meta.dirname, '../fixtures/small-sales.xlsx');

test('an .xlsx upload is parsed (in its own worker) and profiled', async ({ page }) => {
  await mockApi(page, 'fail');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const workerUrls: string[] = [];
  page.on('worker', (w) => workerUrls.push(w.url()));
  await page.goto('/');
  await page.setInputFiles('input[type=file]', XLSX_FILE);
  await expect(page.getByText(/Health score \d+(\.\d)?, \d+ things? to check/)).toBeVisible();
  expect(errors).toEqual([]);
  // a dedicated xlsx worker was started (Chromium reports nested workers too); its code is a separate chunk
  expect(workerUrls.some((u) => /xlsx-worker/.test(u))).toBe(true);
});
