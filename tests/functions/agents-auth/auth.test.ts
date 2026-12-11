// requireOwner negatives (docs/08 §5.3, AC1.10 CN1-CN13). Owner: agent-console-engineer.
// "Rejected" means: the stated status, and no PostgREST / Auth call where the rule says so.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { requireOwner, resetJwksCacheForTests } from '../../../netlify/functions/_lib/auth.ts';
import type { OwnerCheckOptions } from '../../../netlify/functions/_lib/auth.ts';
import { handleList } from '../../../netlify/functions/_lib/routes/list.ts';
import {
  OTHER,
  SITE,
  SUPABASE,
  calls,
  otherKey,
  req,
  resetAll,
  server,
  setEnv,
  startMocks,
  supabase,
  supabaseCalls,
  testDeps,
  token,
} from '../agents-shared/harness.ts';

beforeAll(startMocks);
afterAll(() => server.close());
beforeEach(() => {
  resetAll();
  resetJwksCacheForTests();
});

const POST = { stateChanging: true } satisfies OwnerCheckOptions;
const GET = { stateChanging: false } satisfies OwnerCheckOptions;
const status = (r: Response | { sub: string }) => (r instanceof Response ? r.status : 200);
const code = async (r: Response | { sub: string }) => (r instanceof Response ? ((await r.json()) as { error: string }).error : 'ok');

describe('requireOwner', () => {
  it('accepts the owner: valid ES256 token, pinned sub, super_admin row, live session', async () => {
    const r = await requireOwner(req('/api/agents/chat', { method: 'POST', token: await token() }), 't', POST);
    expect(status(r)).toBe(200);
    expect((r as { sub: string }).sub).toBe('11111111-2222-4333-8444-555555555555');
  });

  it('CN1: bad or missing Origin on a POST is 403 before any network call', async () => {
    const t = await token();
    calls.length = 0;
    for (const origin of [null, 'null', 'http://mise.example', 'https://mise.example:444', `${SITE}/`, 'https://evil.example']) {
      const r = await requireOwner(req('/api/agents/chat', { method: 'POST', token: t, origin }), 't', POST);
      expect(status(r)).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  it('CN2: POST with a non-JSON content type is 415 before any network call', async () => {
    const t = await token();
    calls.length = 0;
    for (const contentType of ['text/plain', 'multipart/form-data; boundary=x', null]) {
      const r = await requireOwner(req('/api/agents/chat', { method: 'POST', token: t, contentType }), 't', POST);
      expect(status(r)).toBe(415);
    }
    expect(calls).toHaveLength(0);
  });

  it('CN3: no token, a cookie, a query token, a non-Bearer scheme or a token over 8 KB is 401 without verification', async () => {
    const t = await token();
    calls.length = 0;
    const cases = [
      req('/api/agents/list'),
      req('/api/agents/list', { headers: { cookie: `sb-access-token=${t}` } }),
      req(`/api/agents/list?access_token=${t}`),
      req('/api/agents/list', { headers: { authorization: `Token ${t}` } }),
      req('/api/agents/list', { headers: { authorization: `Bearer ${'a'.repeat(8193)}` } }),
    ];
    for (const r of cases) expect(status(await requireOwner(r, 't', GET))).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('wrong sub (a valid token for another user) is 403 and never reaches PostgREST', async () => {
    const r = await requireOwner(req('/api/agents/list', { token: await token({ sub: OTHER }) }), 't', GET);
    expect(status(r)).toBe(403);
    expect(supabaseCalls().filter((c) => c.url.includes('/rest/v1/'))).toHaveLength(0);
  });

  it('an ordinary user role is 403, also when user_metadata claims super_admin', async () => {
    supabase.role = 'user';
    const r = await requireOwner(req('/api/agents/list', { token: await token({ userMetadataRole: 'super_admin' }) }), 't', GET);
    expect(status(r)).toBe(403);
  });

  it('CN6: zero rows, two rows or a differently cased role is 403', async () => {
    const t = await token();
    supabase.role = null;
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(403);
    supabase.role = 'super_admin';
    supabase.extraRows = 1;
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(403);
    supabase.extraRows = 0;
    supabase.role = 'Super_Admin';
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(403);
  });

  it('CN7: PostgREST 500 or a lookup over 3 s fails closed with 503', async () => {
    const t = await token();
    supabase.profilesStatus = 500;
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(503);
    supabase.profilesStatus = 200;
    supabase.profilesDelayMs = 3500;
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(503);
  }, 10_000);

  it('PostgREST refusing the token is 401', async () => {
    supabase.profilesStatus = 401;
    expect(status(await requireOwner(req('/api/agents/list', { token: await token() }), 't', GET))).toBe(401);
  });

  it('CN8: the role is never cached (demotion between two requests)', async () => {
    const t = await token();
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(200);
    supabase.role = 'user';
    expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(403);
  });

  it('bad tokens are 401: expired, wrong iss, wrong aud, other key, anonymous, not authenticated', async () => {
    const cases = [
      await token({ expSeconds: -120 }),
      await token({ iss: `${SITE}/auth/v1` }),
      await token({ aud: 'anon' }),
      await token({ key: await otherKey() }),
      await token({ isAnonymous: true }),
      await token({ role: 'anon' }),
      'not.a.jwt',
    ];
    for (const t of cases) expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(401);
  });

  it('alg none and HS256 are refused (ES256 pinned)', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const payload = Buffer.from(
      JSON.stringify({ sub: '11111111-2222-4333-8444-555555555555', iss: `${SUPABASE}/auth/v1`, aud: 'authenticated', role: 'authenticated', exp: now + 600 }),
    ).toString('base64url');
    expect(status(await requireOwner(req('/api/agents/list', { token: `${header}.${payload}.` }), 't', GET))).toBe(401);
    const hsHeader = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT', kid: 'test-kid' })).toString('base64url');
    expect(status(await requireOwner(req('/api/agents/list', { token: `${hsHeader}.${payload}.c2ln` }), 't', GET))).toBe(401);
  });

  it('CN4: the JWKS cannot be fetched -> 503, not 401', async () => {
    supabase.jwksStatus = 500;
    expect(status(await requireOwner(req('/api/agents/list', { token: await token() }), 't', GET))).toBe(503);
  });

  it('CN5: owner pin unset or not a UUID -> 503 for everyone, no PostgREST call', async () => {
    const t = await token();
    for (const pin of [undefined, 'owner', '']) {
      setEnv({ AGENTS_OWNER_USER_ID: pin });
      calls.length = 0;
      expect(status(await requireOwner(req('/api/agents/list', { token: t }), 't', GET))).toBe(503);
      expect(supabaseCalls()).toHaveLength(0);
    }
  });

  it('CN9 / CN11: state-changing calls check the live session; a signed-out session or another user is 401', async () => {
    const t = await token();
    supabase.userStatus = 403;
    expect(await code(await requireOwner(req('/api/agents/chat', { method: 'POST', token: t }), 't', POST))).toBe('session_ended');
    supabase.userStatus = 200;
    supabase.userId = OTHER;
    expect(status(await requireOwner(req('/api/agents/chat', { method: 'POST', token: t }), 't', POST))).toBe(401);
  });

  it('CN10: read-only calls never call /auth/v1/user', async () => {
    await requireOwner(req('/api/agents/list', { token: await token() }), 't', GET);
    expect(supabaseCalls().some((c) => c.url.endsWith('/auth/v1/user'))).toBe(false);
  });

  it('CN12: Approve needs a login within 12 h (amr); missing amr is refused', async () => {
    const opts = { stateChanging: true, freshLogin: true };
    const old = await token({ amrAgeSeconds: 13 * 3600 });
    expect(await code(await requireOwner(req('/api/agents/approve', { method: 'POST', token: old }), 't', opts))).toBe('fresh_login_required');
    const none = await token({ amrAgeSeconds: null });
    expect(await code(await requireOwner(req('/api/agents/approve', { method: 'POST', token: none }), 't', opts))).toBe('fresh_login_required');
    expect(status(await requireOwner(req('/api/agents/approve', { method: 'POST', token: await token() }), 't', opts))).toBe(200);
  });

  it('CN13: error bodies are {error} only with no-store and nosniff; logs never carry the token', async () => {
    const t = await token({ sub: OTHER });
    const logs: string[] = [];
    const orig = console.log;
    console.log = (...a: unknown[]) => logs.push(a.map(String).join(' '));
    try {
      const res = await handleList(req('/api/agents/list', { token: t }), testDeps());
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: 'forbidden' });
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    } finally {
      console.log = orig;
    }
    expect(logs.join('\n')).not.toContain(t);
    expect(logs.join('\n')).not.toMatch(/authorization/i);
  });

  it('the Supabase call carries only the publishable key and the caller token (no secret key)', async () => {
    const t = await token();
    await requireOwner(req('/api/agents/chat', { method: 'POST', token: t }), 't', POST);
    for (const c of supabaseCalls().filter((x) => !x.url.includes('jwks'))) {
      expect(c.headers.apikey).toBe('publishable-test-key');
      expect(c.headers.authorization).toBe(`Bearer ${t}`);
    }
  });
});
