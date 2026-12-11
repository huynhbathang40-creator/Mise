// R2. The /agents console under the real production CSP (incl. Trusted Types). `vite preview` does not apply
// dist/_headers, so the test reads the `/agents*` block of dist/_headers and injects it on the document response.
// Served from the :4174 build (fake Supabase URL, mocked session); the CSP comes from the normal build's _headers
// (connect-src 'self'): Supabase and /api/agents/* are mocked by page.route, so no real request is needed.
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

test.use({ baseURL: 'http://localhost:4174' });

function agentsHeaders(): Record<string, string> {
  const text = readFileSync(resolve(import.meta.dirname, '../../dist/_headers'), 'utf8');
  const out: Record<string, string> = {};
  let inBlock = false;
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) inBlock = line.trim() === '/agents*';
    else if (inBlock && line.trim()) {
      const i = line.indexOf(':');
      out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
    }
  }
  return out;
}

const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('/agents renders under the production CSP with Trusted Types and no violations', async ({ page }) => {
  const headers = agentsHeaders();
  const csp = headers['content-security-policy'] ?? '';
  expect(csp, 'dist/_headers has the /agents CSP (run npm run build first)').toContain("require-trusted-types-for 'script'");
  expect(csp).toContain("trusted-types 'none'");

  const problems: string[] = [];
  page.on('console', (m) => {
    if (/content security policy|trusted ?type|TrustedHTML|TrustedScript/i.test(m.text())) problems.push(`console: ${m.text()} @ ${m.location().url}:${m.location().lineNumber}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
  });

  const exp = Math.floor(Date.now() / 1000) + 3600;
  const sub = '11111111-1111-4111-8111-111111111111';
  const jwt = `${b64u({ alg: 'ES256', typ: 'JWT' })}.${b64u({ sub, role: 'authenticated', exp, iss: 'https://mise-e2e.supabase.co/auth/v1' })}.sig`;
  await page.addInitScript((s) => localStorage.setItem('mise.auth', JSON.stringify(s)), {
    access_token: jwt, refresh_token: 'r', token_type: 'bearer', expires_in: 3600, expires_at: exp,
    user: { id: sub, aud: 'authenticated', role: 'authenticated', email: 'owner@example.test', app_metadata: {}, user_metadata: {} },
  });
  await page.route('https://mise-e2e.supabase.co/**', (r) => r.fulfill({ status: 200, json: {} }));
  await page.route('**/api/agents/**', (r) =>
    new URL(r.request().url()).pathname === '/api/agents/list'
      ? r.fulfill({ json: {
          agents: [{ name: 'qa-engineer', description: 'Tests', personality: 'Friendly and relentless.', modelAlias: 'sonnet', modelId: 'm', skills: [], promptSha: 'f'.repeat(64), promptTokensEstimate: 1, knowledge: [] }],
          spend: { todayTokens: 0, todayBudget: 300000, monthTokens: 0 }, githubTokenDaysLeft: 60, pendingProposals: 0 } })
      : r.fulfill({ json: { proposals: [] } }));

  // Inject the production header set on the document response only.
  let injected = false;
  await page.route('**/agents', async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const res = await route.fetch();
    injected = true;
    await route.fulfill({ response: res, headers: { ...res.headers(), ...headers } });
  });

  await page.goto('/agents');
  expect(injected, 'CSP headers were applied to the document').toBe(true);
  await expect(page.getByRole('tab').first()).toBeVisible();
  await expect(page.getByText('Qa-engineer').or(page.getByText('qa-engineer')).first()).toBeVisible();
  // Finding F10 fixed: zod runs jitless (src/contracts/proposal.ts), so no Trusted Types error is tolerated.
  expect(problems).toEqual([]);
});
