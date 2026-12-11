// Golden files: compare text to a file; `UPDATE_GOLDEN=1 npx vitest run tests/golden` rewrites them (then read the diff).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect } from 'vitest';

export const json = (v: unknown) => JSON.stringify(v, null, 2) + '\n';

export function expectGolden(dir: string, name: string, actual: string): void {
  const file = path.join(dir, name);
  if (process.env.UPDATE_GOLDEN) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  if (!existsSync(file)) throw new Error(`golden file missing: ${file} (run with UPDATE_GOLDEN=1 and review it)`);
  expect(actual, name).toBe(readFileSync(file, 'utf8'));
}

/** Round a number to 4 decimals for `score.json` (the display precision of ADR 0006). */
export const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
