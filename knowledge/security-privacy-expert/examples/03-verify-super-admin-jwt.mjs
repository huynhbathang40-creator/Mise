// Verify a Supabase access token on the server before any /api/agents/* work (decision D1),
// following Supabase "JWT Claims Reference" validation + security guidelines (retrieved 2026-12-10):
// verify the SIGNATURE first, then exp/nbf, iss, aud, role; take super_admin ONLY from app_metadata
// (user_metadata is user-editable). Pinned algorithm, so alg=none / alg-swap tokens are rejected.
// Uses only node:crypto (ES256, as with Supabase asymmetric signing keys / JWKS).
// Run: node knowledge/security-privacy-expert/examples/03-verify-super-admin-jwt.mjs
import { generateKeyPairSync, sign, verify, createHmac } from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const ISS = 'https://abcdefghijklmnopqrst.supabase.co/auth/v1';

export function verifySuperAdmin(token, { publicKey, iss = ISS, now = Math.floor(Date.now() / 1000), leeway = 30 }) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return { ok: false, why: 'malformed' };
  let header, claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url'));
    claims = JSON.parse(Buffer.from(parts[1], 'base64url'));
  } catch { return { ok: false, why: 'malformed' }; }
  if (header.alg !== 'ES256') return { ok: false, why: `alg ${header.alg} not allowed` }; // pin it
  const sigOk = verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}`), { key: publicKey, dsaEncoding: 'ieee-p1363' },
    Buffer.from(parts[2], 'base64url'));
  if (!sigOk) return { ok: false, why: 'bad signature' };
  if (typeof claims.exp !== 'number' || claims.exp + leeway < now) return { ok: false, why: 'expired' };
  if (typeof claims.nbf === 'number' && claims.nbf - leeway > now) return { ok: false, why: 'not yet valid' };
  if (claims.iss !== iss) return { ok: false, why: 'wrong issuer' };
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes('authenticated')) return { ok: false, why: 'wrong audience' };
  if (claims.role !== 'authenticated' || claims.is_anonymous === true) return { ok: false, why: 'not a signed-in user' };
  if (claims.app_metadata?.role !== 'super_admin') return { ok: false, why: 'not super_admin (app_metadata)' };
  return { ok: true, userId: claims.sub, aal: claims.aal };
}

// ---- fixtures ----------------------------------------------------------------------------
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const other = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const now = 1_800_000_000;
const base = { iss: ISS, aud: 'authenticated', sub: '123e4567-e89b-12d3-a456-426614174000', role: 'authenticated',
  aal: 'aal2', session_id: 's1', email: 'owner@example.com', phone: '', is_anonymous: false,
  iat: now - 60, exp: now + 3600, app_metadata: { provider: 'email', role: 'super_admin' }, user_metadata: {} };
function es256(claims, key = privateKey, header = { alg: 'ES256', typ: 'JWT', kid: 'k1' }) {
  const input = `${b64u(JSON.stringify(header))}.${b64u(JSON.stringify(claims))}`;
  return `${input}.${b64u(sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
}
const noneToken = `${b64u('{"alg":"none"}')}.${b64u(JSON.stringify(base))}.`;
const hsInput = `${b64u('{"alg":"HS256"}')}.${b64u(JSON.stringify(base))}`;
const hsToken = `${hsInput}.${createHmac('sha256', 'guessed').update(hsInput).digest('base64url')}`;
const forged = (() => { const [h, , s] = es256(base).split('.'); return `${h}.${b64u(JSON.stringify({ ...base, sub: 'attacker' }))}.${s}`; })();

const cases = [
  ['valid super_admin', es256(base), true],
  ['role only in user_metadata', es256({ ...base, app_metadata: { provider: 'email' }, user_metadata: { role: 'super_admin' } }), false],
  ['expired', es256({ ...base, exp: now - 120 }), false],
  ['wrong issuer', es256({ ...base, iss: 'https://evil.supabase.co/auth/v1' }), false],
  ['anon token', es256({ ...base, role: 'anon', aud: 'anon' }), false],
  ['signed by another key', es256(base, other.privateKey), false],
  ['payload tampered', forged, false],
  ['alg none', noneToken, false],
  ['alg swapped to HS256', hsToken, false],
  ['garbage', 'not.a.jwt.at.all', false],
];
const results = cases.map(([name, tok, want]) => ({ name, want, got: verifySuperAdmin(tok, { publicKey, now }) }));
const pass = results.every((r) => r.got.ok === r.want);
console.log(JSON.stringify(results.map((r) => `${r.got.ok === r.want ? 'ok  ' : 'FAIL'} ${r.name}: ${r.got.ok ? 'accepted' : r.got.why}`), null, 2));
console.log(JSON.stringify({ pass }));
if (!pass) process.exit(1);
