// The check every /api/agents/* Function runs on every request (D17), against a LOCAL mock of a
// Supabase project (no network, no real keys):
//   1. POSTs must come from our own Origin.
//   2. Verify the access token with the project's JWKS (`<url>/auth/v1/.well-known/jwks.json`) using
//      `jose`: algorithm pinned to ES256, issuer `<url>/auth/v1`, audience `authenticated`, expiry.
//   3. Require the `authenticated` Postgres role and a non-anonymous user.
//   4. Read the app role, never from user_metadata or the token's own say-so:
//      option A "profiles": read the caller's OWN profiles row with the caller's token + the
//               PUBLISHABLE key through supabase-js (RLS returns only their row);
//      option B "claim":    read `user_role`, added by the custom access token hook (sql/002).
//   5. Require role === 'super_admin'.
// It also records what supabase-js 2.120.0 auth.getClaims() checks, run against the same mock:
// signature + exp only, NOT iss or aud (read from the package source and proven below). So a Function
// that uses getClaims must still check iss and aud itself.
// Run: node knowledge/supabase-auth-engineer/examples/03-verify-token-and-role.mjs
import { createServer } from 'node:http';
import { generateKeyPairSync, createHmac } from 'node:crypto';
import { SignJWT, exportJWK, jwtVerify, createRemoteJWKSet } from 'jose';
import { createClient } from '@supabase/supabase-js';

// ---- a fake Supabase project ---------------------------------------------------------------
const PUBLISHABLE = 'sb_publishable_TEST_ONLY_not_a_real_key'; // public by design; still fake here
const SECRET_PREFIX = 'sb_' + 'secret_';                         // must never appear in any request
const KID = 'mise-test-key-1';
const key = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const otherKey = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = { ...(await exportJWK(key.publicKey)), kid: KID, alg: 'ES256', use: 'sig' };
const profiles = new Map(); // id -> role
const seen = { jwks: 0, rest: 0, user: 0, badHeaders: 0 };

let ISS; // set after listen
const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  const auth = req.headers.authorization ?? '';
  if ([req.headers.apikey, auth].some((h) => String(h ?? '').includes(SECRET_PREFIX))) seen.badHeaders++;
  const verifyBearer = async () => (await jwtVerify(auth.replace(/^Bearer /, ''), key.publicKey,
    { algorithms: ['ES256'], issuer: ISS, audience: 'authenticated' })).payload;
  if (url.pathname === '/auth/v1/.well-known/jwks.json') { seen.jwks++; return send(200, { keys: [jwk] }); }
  if (url.pathname === '/auth/v1/user') { // what getUser() calls; getClaims() falls back to it for HS* tokens
    seen.user++;
    try { const p = await verifyBearer(); return send(200, { id: p.sub, aud: 'authenticated', role: 'authenticated' }); }
    catch { return send(401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }); }
  }
  if (url.pathname === '/rest/v1/profiles') { // PostgREST + RLS "read own row" policy, emulated
    seen.rest++;
    if (req.headers.apikey !== PUBLISHABLE) return send(401, { message: 'Invalid API key' });
    let claims;
    try { claims = await verifyBearer(); } catch { return send(401, { message: 'JWT invalid' }); }
    const wanted = (url.searchParams.get('id') ?? '').replace(/^eq\./, '');
    const rows = [...profiles].filter(([id]) => id === claims.sub && (!wanted || id === wanted)).map(([, role]) => ({ role }));
    return send(200, rows);
  }
  send(404, {});
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SUPABASE_URL = `http://127.0.0.1:${server.address().port}`;
ISS = `${SUPABASE_URL}/auth/v1`;
const SITE = 'https://mise.example';

// ---- the Function-side check (what /api/agents/* would import) ------------------------------
const JWKS = createRemoteJWKSet(new URL(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`)); // module scope: cached across requests

export async function requireSuperAdmin(request, { roleSource }) {
  if (request.method !== 'GET' && request.headers.get('origin') !== SITE) return { status: 403, why: 'bad origin' };
  const m = /^Bearer ([^\s]+)$/.exec(request.headers.get('authorization') ?? '');
  if (!m) return { status: 401, why: 'no token' };
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(m[1], JWKS, {
      algorithms: ['ES256'], issuer: `${SUPABASE_URL}/auth/v1`, audience: 'authenticated', clockTolerance: 30 }));
  } catch (e) { return { status: 401, why: e.code ?? 'invalid token' }; }
  if (claims.role !== 'authenticated' || claims.is_anonymous === true) return { status: 401, why: 'not a signed-in user' };
  let role;
  if (roleSource === 'claim') {
    role = claims.user_role;
  } else {
    const supabase = createClient(SUPABASE_URL, PUBLISHABLE, {
      global: { headers: { Authorization: `Bearer ${m[1]}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await supabase.from('profiles').select('role').eq('id', claims.sub);
    if (error) return { status: 503, why: 'profile lookup failed' }; // fail closed
    role = data?.[0]?.role;
  }
  if (role !== 'super_admin') return { status: 403, why: `role ${role ?? 'none'}` };
  return { status: 200, userId: claims.sub };
}

// ---- tokens --------------------------------------------------------------------------------
const OWNER = crypto.randomUUID(), USER = crypto.randomUUID(), META = crypto.randomUUID();
profiles.set(OWNER, 'super_admin'); profiles.set(USER, 'user'); profiles.set(META, 'user');
const now = Math.floor(Date.now() / 1000);
const base = (sub, extra = {}) => ({ sub, role: 'authenticated', aal: 'aal1', is_anonymous: false, session_id: crypto.randomUUID(),
  email: `${sub.slice(0, 4)}@example.com`, app_metadata: { provider: 'email' }, user_metadata: {}, ...extra });
async function token(claims, { k = key.privateKey, iss = ISS, aud = 'authenticated', exp = now + 3600, kid = KID } = {}) {
  return new SignJWT(claims).setProtectedHeader({ alg: 'ES256', typ: 'JWT', kid })
    .setIssuer(iss).setAudience(aud).setIssuedAt(now - 60).setExpirationTime(exp).sign(k);
}
const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const forgedHs = (() => { const input = `${b64u({ alg: 'HS256', typ: 'JWT' })}.${b64u({ ...base(OWNER), iss: ISS, aud: 'authenticated', exp: now + 3600, user_role: 'super_admin' })}`;
  return `${input}.${createHmac('sha256', 'guessed-secret').update(input).digest('base64url')}`; })();
const algNone = `${b64u({ alg: 'none' })}.${b64u({ ...base(OWNER), iss: ISS, aud: 'authenticated', exp: now + 3600 })}.`;

const req = (tok, { method = 'POST', origin = SITE } = {}) => new Request(`${SITE}/api/agents/chat`, { method,
  headers: { ...(tok ? { authorization: `Bearer ${tok}` } : {}), ...(origin ? { origin } : {}) } });

const cases = [
  ['owner, role from profiles', req(await token(base(OWNER))), 'profiles', 200],
  ['owner, role from hook claim', req(await token(base(OWNER, { user_role: 'super_admin' }))), 'claim', 200],
  ['ordinary user', req(await token(base(USER))), 'profiles', 403],
  ['user_metadata.role = super_admin', req(await token(base(META, { user_metadata: { role: 'super_admin' } }))), 'profiles', 403],
  ['app_metadata.role = super_admin but profile says user', req(await token(base(USER, { app_metadata: { role: 'super_admin' } }))), 'profiles', 403],
  ['hook claim says user', req(await token(base(USER, { user_role: 'user' }))), 'claim', 403],
  ['no token', req(null), 'profiles', 401],
  ['expired', req(await token(base(OWNER), { exp: now - 120 })), 'profiles', 401],
  ['wrong issuer (another project)', req(await token(base(OWNER), { iss: 'https://other.supabase.co/auth/v1' })), 'profiles', 401],
  ['wrong issuer + hook claim super_admin', req(await token(base(OWNER, { user_role: 'super_admin' }), { iss: 'https://other.supabase.co/auth/v1' })), 'claim', 401],
  ['wrong audience + hook claim super_admin', req(await token(base(OWNER, { user_role: 'super_admin' }), { aud: 'some-other-api' })), 'claim', 401],
  ['audience anon', req(await token({ ...base(OWNER), role: 'anon' }, { aud: 'anon' })), 'profiles', 401],
  ['anonymous sign-in user', req(await token(base(OWNER, { is_anonymous: true }))), 'profiles', 401],
  ['signed by another key, same kid', req(await token(base(OWNER, { user_role: 'super_admin' }), { k: otherKey.privateKey })), 'claim', 401],
  ['alg HS256 with a guessed secret', req(forgedHs), 'claim', 401],
  ['alg none', req(algNone), 'claim', 401],
  ['owner token but wrong Origin (CSRF)', req(await token(base(OWNER)), { origin: 'https://evil.example' }), 'profiles', 403],
  ['owner token, POST without Origin', req(await token(base(OWNER)), { origin: null }), 'profiles', 403],
];

const results = [];
for (const [name, request, roleSource, want] of cases) {
  const got = await requireSuperAdmin(request, { roleSource });
  results.push({ name, pass: got.status === want, detail: `${got.status} ${got.why ?? ''}`.trim() });
}

// ---- what supabase-js getClaims() really checks (2.120.0) ------------------------------------
const sb = createClient(SUPABASE_URL, PUBLISHABLE, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
const gc = async (t) => sb.auth.getClaims(t);
let r = await gc(await token(base(OWNER)));
results.push({ name: 'getClaims: accepts a valid ES256 token via JWKS', pass: !r.error && r.data.claims.sub === OWNER, detail: r.error?.message });
r = await gc(await token(base(OWNER), { k: otherKey.privateKey }));
results.push({ name: 'getClaims: rejects a bad signature', pass: !!r.error, detail: r.error?.message });
r = await gc(await token(base(OWNER), { exp: now - 120 }));
results.push({ name: 'getClaims: rejects an expired token', pass: !!r.error, detail: r.error?.message });
r = await gc(await token(base(OWNER), { iss: 'https://other.supabase.co/auth/v1', aud: 'anon' }));
results.push({ name: 'getClaims: does NOT check iss/aud (so check them yourself)', pass: !r.error && r.data.claims.aud === 'anon', detail: r.error?.message });
const userCalls = seen.user;
r = await gc(forgedHs);
results.push({ name: 'getClaims: HS256 token falls back to a getUser() call, which rejects it', pass: !!r.error && seen.user === userCalls + 1, detail: r.error?.message });

results.push({ name: 'JWKS is cached: one fetch by jose + one by supabase-js for all checks above', pass: seen.jwks === 2, detail: `jwks fetches ${seen.jwks}` });
results.push({ name: 'no request ever carried a secret key', pass: seen.badHeaders === 0, detail: seen.badHeaders });

for (const x of results) console.log(`${x.pass ? 'ok  ' : 'FAIL'} ${x.name}: ${x.detail}`);
const pass = results.every((x) => x.pass);
console.log(JSON.stringify({ pass, checks: results.length }));
server.close();
process.exit(pass ? 0 : 1);
