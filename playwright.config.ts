// E2E config (docs/09). Owner: qa-engineer. Run: `npm run e2e` (builds, then serves with `vite preview`).
// Two servers: :4173 = the normal build (empty env, like Netlify), :4174 = a build with a FAKE Supabase URL and
// publishable key so /agents can be exercised with a mocked session (no real Supabase is ever contacted).
// The browser is Chromium everywhere (only Chromium is installed here); iPhone 14 runs as Chromium with its
// viewport, DPR and touch settings, so WebKit-only bugs are NOT covered (see docs/09 results).
import { existsSync } from 'node:fs';
import { defineConfig, devices } from '@playwright/test';

const executablePath =
  process.env.PW_CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const chromium = { browserName: 'chromium' as const, launchOptions: executablePath ? { executablePath } : {} };

export const MAIN_URL = 'http://localhost:4173';
export const AUTH_URL = 'http://localhost:4174';
const AUTH_DIR = 'node_modules/.cache/mise-e2e-auth';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  retries: 0,
  reporter: [['list']],
  use: { baseURL: MAIN_URL, trace: 'off', serviceWorkers: 'block', acceptDownloads: true, ...chromium },
  projects: [
    { name: 'iphone-14', use: { ...devices['iPhone 14'], ...chromium } },
    { name: 'pixel-7', use: { ...devices['Pixel 7'], ...chromium } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], ...chromium } },
  ],
  webServer: [
    {
      command: 'npm run build && npx vite preview --port 4173 --strictPort',
      url: MAIN_URL,
      reuseExistingServer: true,
      timeout: 240_000,
    },
    {
      command:
        `VITE_SUPABASE_URL=https://mise-e2e.supabase.co VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_e2e_placeholder ` +
        `npx vite build --outDir ${AUTH_DIR} --emptyOutDir && ` +
        `npx vite preview --outDir ${AUTH_DIR} --port 4174 --strictPort --bypass-lock`,
      url: AUTH_URL,
      reuseExistingServer: true,
      timeout: 240_000,
    },
  ],
});
