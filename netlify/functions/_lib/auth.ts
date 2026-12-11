// The one login check for every `/api/agents/*` Function (D1, D17, docs/08 §5.3 and AC1.1, ADR 0008).
// Owner: agent-console-engineer. The only module that imports `jose` (build contract §2).
//
// Order, on EVERY request, cheap local checks first and network last; the first failure answers:
//   1 method (the route checks it)            405
//   2 Origin === URL for state-changing calls  403   (+ Content-Type application/json: 415)   no network yet
//   3 Authorization: Bearer <token>, <= 8 KB   401   (never a cookie or the query string)
//   - console configured (Supabase URL, publishable key, a UUID owner pin)   503 fail closed, before any network
//   4 jose + JWKS: ES256 pinned, iss from VITE_SUPABASE_URL (never the request host), aud authenticated, exp
//                                              401 bad token / 503 JWKS unreachable
//   5 role === 'authenticated', is_anonymous !== true, sub is a UUID          401
//   6 sub === AGENTS_OWNER_USER_ID             403
//   7 own public.profiles row under RLS (caller's token + publishable key): exactly one row, id === sub,
//     role === 'super_admin'                   403 / 401 (PostgREST refused the token) / 503 (timeout, 5xx, junk)
//   8 state-changing only: GET /auth/v1/user, user.id === sub    401 / 503
//   9 Approve only: newest amr timestamp within 12 h             401 fresh_login_required
// The role is never cached. No secret key is read here or anywhere (D17). Supabase is called with plain fetch on the
// project URL (supabase-js lives only in src/app/api/auth.ts, build contract §2); Functions are not under the CSP.
import { createRemoteJWKSet, errors as joseErrors, jwtVerify } from 'jose';
import type { JWTPayload } from 'jose';
import { readEnv } from './env.ts';
import { errorResponse, originMatches } from './http.ts';

export const MAX_TOKEN_LENGTH = 8192;
export const FRESH_LOGIN_SECONDS = 12 * 60 * 60;
export const SUPABASE_TIMEOUT_MS = 3000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface OwnerCheckOptions {
  /** Chat turn, job create/cancel, proposal reject, Approve: also calls GET /auth/v1/user (step 8). */
  stateChanging: boolean;
  /** Approve only: the newest `amr` timestamp must be within 12 h (step 9). */
  freshLogin?: boolean;
  /** Tests: a fixed clock in seconds. */
  nowSeconds?: () => number;
}

export interface Owner {
  sub: string;
  token: string;
}

/** Which step refused, for the one log line (never the token, never claims other than `sub`). */
export type AuthStep =
  | 'origin'
  | 'content_type'
  | 'token'
  | 'config'
  | 'jwt'
  | 'claims'
  | 'pin'
  | 'role'
  | 'session'
  | 'fresh_login';

function refuse(status: number, code: string, step: AuthStep, route: string, sub?: string): Response {
  console.log(JSON.stringify({ event: 'agents_auth', route, outcome: status, step, ...(sub ? { sub } : {}) }));
  return errorResponse(status, code);
}

// Module scope: one cached key set per Supabase URL; jose refetches on an unknown `kid`, so rotation works.
const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
function jwksFor(supabaseUrl: string) {
  let set = jwksCache.get(supabaseUrl);
  if (!set) {
    set = createRemoteJWKSet(new URL(`${supabaseUrl}/auth/v1/.well-known/jwks.json`), {
      timeoutDuration: SUPABASE_TIMEOUT_MS,
    });
    jwksCache.set(supabaseUrl, set);
  }
  return set;
}

/** Tests only: forget cached key sets (for the JWKS outage case). */
export function resetJwksCacheForTests(): void {
  jwksCache.clear();
}

/** jose error codes that mean "this token is bad" (401). Anything else (timeout, network, bad JWKS) is 503. */
const BAD_TOKEN_CODES = new Set([
  'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
  'ERR_JWT_EXPIRED',
  'ERR_JWT_CLAIM_VALIDATION_FAILED',
  'ERR_JOSE_ALG_NOT_ALLOWED',
  'ERR_JWKS_NO_MATCHING_KEY',
  'ERR_JWKS_MULTIPLE_MATCHING_KEYS',
  'ERR_JWS_INVALID',
  'ERR_JWT_INVALID',
  'ERR_JOSE_NOT_SUPPORTED',
]);

function isBadToken(e: unknown): boolean {
  return e instanceof joseErrors.JOSEError && BAD_TOKEN_CODES.has(e.code);
}

interface SupabaseConfig {
  url: string;
  publishableKey: string;
  ownerId: string;
}

function readConfig(): SupabaseConfig | null {
  const url = readEnv('VITE_SUPABASE_URL')?.replace(/\/+$/, '');
  const publishableKey = readEnv('VITE_SUPABASE_PUBLISHABLE_KEY');
  const ownerId = readEnv('AGENTS_OWNER_USER_ID');
  if (!url || !/^https:\/\/[^/]+$/.test(url) || !publishableKey || !ownerId || !UUID.test(ownerId)) return null;
  return { url, publishableKey, ownerId: ownerId.toLowerCase() };
}

function bearer(req: Request): string | null {
  const h = req.headers.get('authorization');
  if (h === null) return null;
  const m = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(h);
  return m ? (m[1] as string) : null;
}

type Lookup<T> = { ok: true; value: T } | { ok: false; status: 401 | 403 | 503 };

async function supabaseGet(cfg: SupabaseConfig, token: string, path: string): Promise<Response | null> {
  try {
    return await fetch(`${cfg.url}${path}`, {
      method: 'GET',
      headers: { apikey: cfg.publishableKey, authorization: `Bearer ${token}`, accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
  } catch {
    return null; // timeout or network: the caller fails closed (503)
  }
}

/** Step 7: the caller's own `profiles` row, read under RLS with the caller's token. */
async function readOwnRole(cfg: SupabaseConfig, token: string, sub: string): Promise<Lookup<string>> {
  const res = await supabaseGet(cfg, token, `/rest/v1/profiles?select=id,role&id=eq.${encodeURIComponent(sub)}`);
  if (res === null) return { ok: false, status: 503 };
  if (res.status === 401) return { ok: false, status: 401 };
  if (res.status !== 200) return { ok: false, status: 503 };
  let rows: unknown;
  try {
    rows = await res.json();
  } catch {
    return { ok: false, status: 503 };
  }
  if (!Array.isArray(rows)) return { ok: false, status: 503 };
  if (rows.length !== 1) return { ok: false, status: 403 };
  const row = rows[0] as { id?: unknown; role?: unknown };
  if (typeof row !== 'object' || row === null || row.id !== sub) return { ok: false, status: 403 };
  return typeof row.role === 'string' ? { ok: true, value: row.role } : { ok: false, status: 403 };
}

/** Step 8: the session still exists (a signed-out token is refused) and belongs to `sub`. */
async function checkSession(cfg: SupabaseConfig, token: string, sub: string): Promise<Lookup<true>> {
  const res = await supabaseGet(cfg, token, '/auth/v1/user');
  if (res === null || res.status >= 500) return { ok: false, status: 503 };
  if (res.status !== 200) return { ok: false, status: 401 }; // session_not_found, user_not_found, bad_jwt
  let user: unknown;
  try {
    user = await res.json();
  } catch {
    return { ok: false, status: 503 };
  }
  const id = typeof user === 'object' && user !== null ? (user as { id?: unknown }).id : undefined;
  return typeof id === 'string' && id.toLowerCase() === sub ? { ok: true, value: true } : { ok: false, status: 401 };
}

function newestAmr(payload: JWTPayload): number | null {
  const amr = (payload as { amr?: unknown }).amr;
  if (!Array.isArray(amr)) return null;
  let newest: number | null = null;
  for (const entry of amr) {
    const ts = typeof entry === 'object' && entry !== null ? (entry as { timestamp?: unknown }).timestamp : undefined;
    if (typeof ts === 'number' && Number.isFinite(ts) && (newest === null || ts > newest)) newest = ts;
  }
  return newest;
}

/**
 * The full §5.3 check. Returns the owner (`sub` and the token, for nothing but this request) or the refusal Response.
 * `route` is only for the log line.
 */
export async function requireOwner(req: Request, route: string, opts: OwnerCheckOptions): Promise<Owner | Response> {
  const method = req.method.toUpperCase();
  // 2. Origin first: a cross-site POST never reaches the JWKS, PostgREST or Auth.
  if (STATE_CHANGING.has(method)) {
    if (!originMatches(req, readEnv('URL'))) return refuse(403, 'forbidden_origin', 'origin', route);
    const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== 'application/json') return refuse(415, 'unsupported_media_type', 'content_type', route);
  }
  // 3. Bearer only.
  const token = bearer(req);
  if (token === null || token.length > MAX_TOKEN_LENGTH) return refuse(401, 'unauthorized', 'token', route);

  const cfg = readConfig();
  if (cfg === null) return refuse(503, 'console_not_configured', 'config', route);

  // 4. Signature, alg, iss, aud, exp.
  let payload: JWTPayload;
  try {
    const verified = await jwtVerify(token, jwksFor(cfg.url), {
      algorithms: ['ES256'],
      issuer: `${cfg.url}/auth/v1`,
      audience: 'authenticated',
      clockTolerance: 30,
      ...(opts.nowSeconds ? { currentDate: new Date(opts.nowSeconds() * 1000) } : {}),
    });
    payload = verified.payload;
  } catch (e) {
    return isBadToken(e)
      ? refuse(401, 'unauthorized', 'jwt', route)
      : refuse(503, 'auth_unavailable', 'jwt', route);
  }

  // 5. Claims.
  const sub = typeof payload.sub === 'string' ? payload.sub.toLowerCase() : '';
  const claims = payload as { role?: unknown; is_anonymous?: unknown };
  if (claims.role !== 'authenticated' || claims.is_anonymous === true || !UUID.test(sub)) {
    return refuse(401, 'unauthorized', 'claims', route);
  }
  // 6. Owner pin.
  if (sub !== cfg.ownerId) return refuse(403, 'forbidden', 'pin', route, sub);

  // 7. Role from profiles, never cached.
  const role = await readOwnRole(cfg, token, sub);
  if (!role.ok) return refuse(role.status, role.status === 503 ? 'auth_unavailable' : role.status === 401 ? 'unauthorized' : 'forbidden', 'role', route, sub);
  if (role.value !== 'super_admin') return refuse(403, 'forbidden', 'role', route, sub);

  // 8. Session still alive, for anything that spends money or changes state.
  if (opts.stateChanging) {
    const session = await checkSession(cfg, token, sub);
    if (!session.ok) return refuse(session.status, session.status === 503 ? 'auth_unavailable' : 'session_ended', 'session', route, sub);
  }
  // 9. Fresh login (Approve).
  if (opts.freshLogin) {
    const now = opts.nowSeconds ? opts.nowSeconds() : Math.floor(Date.now() / 1000);
    const newest = newestAmr(payload);
    if (newest === null || now - newest > FRESH_LOGIN_SECONDS) {
      return refuse(401, 'fresh_login_required', 'fresh_login', route, sub);
    }
  }
  return { sub, token };
}

/** Narrowing helper for route code. */
export function isOwner(x: Owner | Response): x is Owner {
  return !(x instanceof Response);
}
