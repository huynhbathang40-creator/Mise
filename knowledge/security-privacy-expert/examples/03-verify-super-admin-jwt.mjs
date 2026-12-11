// Verify a Supabase access token on the server before any /api/agents/* work (D1, D17; docs/08 §5.3),
// following Supabase "JWT Claims Reference" validation + security guidelines (retrieved 2026-12-10):
// verify the SIGNATURE first, then exp/nbf, iss, aud, role; pin the owner's user id; then read the role from
// public.profiles (D17: the caller's own row, read under RLS with the caller's token + the publishable key;
// option A in docs/08, pending VS2). NEVER from user_metadata (user-editable) and no longer from app_metadata.
// A failed role lookup fails closed (503). Pinned algorithm, so alg=none / alg-swap tokens are rejected.
// Uses only node:crypto (ES256, as with Supabase asymmetric signing keys / JWKS).
// The same check against a local Supabase mock with jose is in knowledge/supabase-auth-engineer/examples/03.
// Run: node knowledge/security-privacy-expert/examples/03-verify-super-admin-jwt.mjs
import { generateKeyPairSync, sign, verify, createHmac } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const ISS = 'https://abcdefghijklmnopqrst.supabase.co/auth/v1';
const OWNER = '123e4567-e89b-12d3-a456-426614174000';   // AGENTS_OWNER_USER_ID

/** Step 2 of docs/08 §5.3: a signed-in user's verified claims, or a 401 reason. */
export function verifyToken(token, { publicKey, iss = ISS, now = Math.floor(Date.now() / 1000), leeway = 30 }) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return { ok: false, status: 401, why: 'malformed' };
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
  } catch { return { ok: false, status: 401, why: 'malformed' }; }
  const no = (why) => ({ ok: false, status: 401, why });
  if (header.alg !== 'ES256') return no(`alg ${header.alg} not allowed`); // pin it
  const sigOk = verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(parts[2], 'base64url'));
  if (!sigOk) return no('bad signature');
  if (typeof claims.exp !== 'number' || claims.exp + leeway < now) return no('expired');
  if (typeof claims.nbf === 'number' && claims.nbf - leeway > now) return no('not yet valid');
  if (claims.iss !== iss) return no('wrong issuer');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes('authenticated')) return no('wrong audience');
  if (claims.role !== 'authenticated' || claims.is_anonymous === true) return no('not a signed-in user');
  return { ok: true, claims };
}

/**
 * Steps 2-4: token, owner pin, then role from profiles.
 * `readOwnProfile(sub, token)` stands for GET <SUPABASE_URL>/rest/v1/profiles?id=eq.<sub>&select=id,role with
 * apikey = publishable key and Authorization = the caller's token; RLS returns at most the caller's own row.
 */
export async function verifySuperAdmin(token, { publicKey, now, ownerId = OWNER, readOwnProfile }) {
  const v = verifyToken(token, { publicKey, now });
  if (!v.ok) return v;
  const sub = v.claims.sub;
  if (sub !== ownerId) return { ok: false, status: 403, why: 'not the pinned owner' };
  let rows;
  try { rows = await readOwnProfile(sub, token); } catch { return { ok: false, status: 503, why: 'role lookup failed (fail closed)' }; }
  if (!Array.isArray(rows) || rows.length !== 1 || rows[0].id !== sub) return { ok: false, status: 403, why: 'no own profiles row' };
  if (rows[0].role !== 'super_admin') return { ok: false, status: 403, why: 'not super_admin (profiles.role)' };
  return { ok: true, status: 200, userId: sub };
}

// ---- fixtures ----------------------------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const now = 1_800_000_000;
const base = { iss: ISS, aud: 'authenticated', sub: '123e4567-e89b-12d3-a456-426614174000', role: 'authenticated',
  aal: 'aal2', session_id: 's1', email: 'owner@example.com', phone: '', is_anonymous: false,
  iat: now - 60, exp: now + 3600, app_metadata: { provider: 'email' }, user_metadata: {} };
function es256(claims, key = privateKey, header = { alg: 'ES256', typ: 'JWT', kid: 'k1' }) {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
  return `${input}.${b64u(sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
}
const noneToken = `${b64u('{"alg":"none"}')}.${b64u(JSON.stringify(base))}.`;
const hsInput = `${b64u('{"alg":"HS256"}')}.${b64u(JSON.stringify(base))}`;
const hsToken = `${hsInput}.${createHmac('sha256', 'guessed').update(hsInput).digest('base64url')}`;
const forged = (() => { const [h, , s] = es256(base).split('.'); return `${h}.${b64u(JSON.stringify({ ...base, sub: 'attacker' }))}.${s}`; })();

// A fake profiles table behind RLS: the lookup returns only the row whose id is the caller's sub.
const PROFILES = { [OWNER]: 'super_admin', 'second-admin-by-mistake': 'super_admin', 'u-normal': 'user' };
const rls = (table) => async (sub) => (table[sub] ? [{ id: sub, role: table[sub] }] : []);
const down = async () => { throw new Error('ECONNREFUSED'); };

const cases = [
  ['valid owner, profiles.role = super_admin', es256(base), 200],
  ['role only in user_metadata, profiles says user', es256({ ...base, user_metadata: { role: 'super_admin' } }), 403, rls({ [OWNER]: 'user' })],
  ['role only in app_metadata (pre-D17 source), profiles says user', es256({ ...base, app_metadata: { role: 'super_admin' } }), 403, rls({ [OWNER]: 'user' })],
  ['normal signed-up user', es256({ ...base, sub: 'u-normal' }), 403],
  ['second account promoted by mistake (not the pinned owner)', es256({ ...base, sub: 'second-admin-by-mistake' }), 403],
  ['owner, but no profiles row', es256(base), 403, rls({})],
  ['owner, Supabase REST unreachable', es256(base), 503, down],
  ['expired', es256({ ...base, exp: now - 120 }), 401],
  ['wrong issuer', es256({ ...base, iss: 'https://evil.supabase.co/auth/v1' }), 401],
  ['anon token', es256({ ...base, role: 'anon', aud: 'anon' }), 401],
  ['signed by another key', es256(base, other.privateKey), 401],
  ['payload tampered', forged, 401],
  ['alg none', noneToken, 401],
  ['alg swapped to HS256', hsToken, 401],
  ['garbage', 'not.a.jwt.at.all', 401],
];
const results = [];
for (const [name, tok, want, lookup = rls(PROFILES)] of cases)
  results.push({ name, want, got: await verifySuperAdmin(tok, { publicKey, now, readOwnProfile: lookup }) });
const pass = results.every((r) => r.got.status === r.want);
console.log(JSON.stringify(results.map((r) => `${r.got.status === r.want ? 'ok  ' : 'FAIL'} ${r.name}: ${r.got.status} ${r.got.ok ? 'accepted' : r.got.why}`), null, 2));
console.log(JSON.stringify({ pass }));
if (!pass) process.exit(1);
