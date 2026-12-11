// 4. Agent Console at /agents. Served from the :4174 build that has a FAKE Supabase URL + publishable key baked in.
// The Supabase session is seeded into localStorage (key `mise.auth`) with an unexpired fake JWT; every /api/agents/*
// call is mocked by page.route. Approve is server-side only: the GitHub half (blobs -> tree -> commit -> PATCH ref
// force:false, stale case) is covered by tests/functions/agents-approve/approve.test.ts (msw), run in this task.
import { expect, test, type Page, type Route } from '@playwright/test';
import { axeScan, collectErrors } from './support.ts';

// Port 4174 = the build with a fake Supabase URL (see playwright.config.ts).
test.use({ baseURL: 'http://localhost:4174' });

const b64u = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const SUB = '11111111-1111-4111-8111-111111111111';
function session() {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = `${b64u({ alg: 'ES256', typ: 'JWT' })}.${b64u({ sub: SUB, role: 'authenticated', exp, iss: 'https://mise-e2e.supabase.co/auth/v1' })}.sig`;
  return {
    access_token: jwt,
    refresh_token: 'refresh-e2e',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: exp,
    user: { id: SUB, aud: 'authenticated', role: 'authenticated', email: 'owner@example.test', app_metadata: { provider: 'email' }, user_metadata: {} },
  };
}

const PID = 'AAAAAAAAAAAAAAAAAAAAAA';
const SHA = 'a'.repeat(40);
const LIST = {
  agents: [
    { name: 'qa-engineer', description: 'Tests', personality: 'Friendly and relentless.', modelAlias: 'sonnet', modelId: 'model-sonnet-e2e', skills: ['test-engineering'], promptSha: 'f'.repeat(64), promptTokensEstimate: 1200, knowledge: [{ path: 'docs/playwright.md', bytes: 100, title: 'Playwright notes', retrieved: '2026-12-10' }] },
    { name: 'bi-expert', description: 'BI', personality: 'Precise about DAX.', modelAlias: 'opus', modelId: 'model-opus-e2e', skills: [], promptSha: 'e'.repeat(64), promptTokensEstimate: 900, knowledge: [] },
  ],
  spend: { todayTokens: 1200, todayBudget: 300000, monthTokens: 5000 },
  githubTokenDaysLeft: 60,
  pendingProposals: 1,
};
const VIEW = {
  id: PID, status: 'pending', agent: 'qa-engineer', modelId: 'model-sonnet-e2e', title: 'Add smoke test', rationale: 'Covers the home page.',
  baseSha: SHA, createdAt: '2026-12-11T10:00:00.000Z',
  files: [{ path: 'tests/e2e/smoke.spec.ts', action: 'update', content: 'line one\nNEW LINE\nline three\n', baseContent: 'line one\nOLD LINE\nline three\n', bytes: 30 }],
  flags: [], problems: [], usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, commitSha: null, reason: null,
};

interface Seen { auth: string[]; approveBodies: unknown[]; chatBodies: unknown[] }

async function boot(page: Page, opts: { list: 'ok' | 403 | 401 | 503; approve?: 'ok' | 'stale' } = { list: 'ok' }, signedIn = true): Promise<Seen> {
  const seen: Seen = { auth: [], approveBodies: [], chatBodies: [] };
  if (signedIn) await page.addInitScript((s) => localStorage.setItem('mise.auth', JSON.stringify(s)), session());
  await page.route('https://mise-e2e.supabase.co/**', (r) => r.fulfill({ status: 200, json: {} })); // never reaches the network
  await page.route('**/api/agents/**', async (route: Route) => {
    const req = route.request();
    const p = new URL(req.url()).pathname;
    seen.auth.push(req.headers()['authorization'] ?? '');
    if (p === '/api/agents/list') {
      if (opts.list === 'ok') return route.fulfill({ json: LIST });
      return route.fulfill({ status: opts.list, json: { error: opts.list === 403 ? 'forbidden' : opts.list === 401 ? 'unauthorized' : 'console_unavailable' } });
    }
    if (p === '/api/agents/proposals') return route.fulfill({ json: { proposals: [{ id: PID, status: 'pending', agent: 'qa-engineer', title: 'Add smoke test', createdAt: VIEW.createdAt, fileCount: 1, flagCount: 0 }] } });
    if (p === `/api/agents/proposals/${PID}`) return route.fulfill({ json: VIEW });
    if (p === '/api/agents/approve') {
      seen.approveBodies.push(req.postDataJSON());
      if (opts.approve === 'stale') return route.fulfill({ status: 409, json: { error: 'stale' } });
      return route.fulfill({ json: { status: 'committed', commitSha: 'b'.repeat(40), rollback: [] } });
    }
    if (p === '/api/agents/chat') {
      seen.chatBodies.push(req.postDataJSON());
      const ev = (e: string, d: unknown) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
        body: ev('meta', { sessionId: 'S'.repeat(22), turn: 1, modelId: 'model-sonnet-e2e', promptSha: 'f'.repeat(64) }) +
          ev('text', { delta: 'Hello owner, here is the plan.' }) +
          ev('proposal', { id: PID, title: 'Add smoke test', paths: ['tests/e2e/smoke.spec.ts'], flags: 0 }) +
          ev('done', { stopReason: 'end_turn', turn: 1 }),
      });
    }
    return route.fulfill({ status: 404, json: { error: 'not_mocked' } });
  });
  return seen;
}

test('non-super_admin (403) sees the gate, not the console', async ({ page }) => {
  const seen = await boot(page, { list: 403 });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Not available for your account' })).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await expect(page.getByRole('tablist')).toHaveCount(0);
  await expect(page.getByText('Qa-engineer').or(page.getByText('qa-engineer'))).toHaveCount(0);
  await expect(page.getByText('Friendly and relentless.')).toHaveCount(0);
  expect(seen.auth.every((a) => a.startsWith('Bearer '))).toBe(true);
});

test('signed out sees the owner sign-in form and the list is never requested', async ({ page }) => {
  const seen = await boot(page, { list: 'ok' }, false);
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAttribute('type', 'password');
  expect(seen.auth).toEqual([]);
});

test('expired session (401) shows "Your session ended"; 503 shows "couldn\'t check", never "denied"', async ({ page }) => {
  await boot(page, { list: 401 });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Your session ended' })).toBeVisible();
  await page.unrouteAll();
  await boot(page, { list: 503 });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: /couldn.t check your access/ })).toBeVisible();
  await expect(page.getByText('Not available for your account')).toHaveCount(0);
});

test('console: agent cards, chat with streaming reply, proposal diff, Approve -> committed', async ({ page }) => {
  const errors = collectErrors(page);
  const seen = await boot(page, { list: 'ok', approve: 'ok' });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Agent Console' })).toBeVisible();

  // cards: name, model, personality, knowledge
  const cards = page.getByRole('list', { name: 'Agents' }).getByRole('listitem');
  await expect(cards).toHaveCount(2);
  const qa = cards.filter({ hasText: 'qa-engineer' });
  await expect(qa.getByRole('heading', { name: 'qa-engineer' })).toBeVisible();
  await expect(qa).toContainText('sonnet');
  await expect(qa).toContainText('model-sonnet-e2e');
  await expect(qa).toContainText('Friendly and relentless.');
  await qa.getByText(/Knowledge \(1 files\)/).click();
  await expect(qa).toContainText('docs/playwright.md');
  await expect(qa).toContainText('retrieved 2026-12-10');
  await expect(page.getByText(/Spent today: 1,200 of 300,000 tokens/)).toBeVisible();

  // chat
  await qa.getByRole('button', { name: 'Chat: qa-engineer' }).click();
  await page.getByLabel(/Describe the task/).fill('Write a smoke test');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Hello owner, here is the plan.')).toBeVisible();
  await expect(page.getByText('Proposal: Add smoke test (1 files)')).toBeVisible();
  expect(seen.chatBodies[0]).toEqual({ agent: 'qa-engineer', sessionId: null, expectedTurn: 0, text: 'Write a smoke test' });
  expect(Object.keys(seen.chatBodies[0] as object).sort()).toEqual(['agent', 'expectedTurn', 'sessionId', 'text']);

  // proposal diff + approve
  await page.getByRole('tab', { name: 'Proposals' }).click();
  await page.getByRole('button', { name: /Add smoke test/ }).click();
  await expect(page.getByText('Covers the home page.')).toBeVisible();
  await expect(page.getByText('tests/e2e/smoke.spec.ts').first()).toBeVisible();
  await expect(page.getByText('NEW LINE')).toBeVisible();
  await expect(page.getByText('OLD LINE')).toBeVisible();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and commit' }).click();
  await expect.poll(() => seen.approveBodies.length).toBe(1);
  // finding F3: ProposalsTab.approve() calls show() after setResult(), and show() clears the result, so the outcome
  // message never stays on screen. Soft so the rest of the flow is still checked.
  await expect.soft(page.getByText('Committed bbbbbbb.'), 'Approve outcome message must stay visible (F3)').toBeVisible({ timeout: 3000 });
  expect(seen.approveBodies).toEqual([{ proposalId: PID, expectedBaseSha: SHA, acknowledgedFlags: false }]);
  expect(errors).toEqual([]);
});

test('Approve on a stale proposal shows the stale message', async ({ page }) => {
  const seen = await boot(page, { list: 'ok', approve: 'stale' });
  await page.goto('/agents');
  await page.getByRole('tab', { name: 'Proposals' }).click();
  await page.getByRole('button', { name: /Add smoke test/ }).click();
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and commit' }).click();
  await expect.poll(() => seen.approveBodies.length).toBe(1);
  // finding F3 (same cause): the stale message is cleared by the reload that follows.
  await expect(page.getByText('Main changed since this was proposed. Ask the agent to redo it.'), 'stale message must stay visible (F3)').toBeVisible({ timeout: 3000 });
});

test('axe: gate (denied) and console have no serious or critical violations', async ({ page }, testInfo) => {
  await boot(page, { list: 403 });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Not available for your account' })).toBeVisible();
  expect(await axeScan(page, testInfo, 'agents-denied')).toEqual([]);
  await page.unrouteAll();
  await boot(page, { list: 'ok' });
  await page.goto('/agents');
  await expect(page.getByRole('heading', { name: 'Agent Console' })).toBeVisible();
  expect(await axeScan(page, testInfo, 'agents-console')).toEqual([]);
});
