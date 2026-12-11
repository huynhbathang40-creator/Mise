// JSON and header helpers for every Function (docs/07 "Routes" notes, docs/08 §5.3). Owner: netlify-engineer.
// `netlify.toml` header rules are NOT applied to Function responses, so each response sets its own headers here.
import type { ZodType } from 'zod';

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
} as const;

export interface ResponseOptions {
  /** Default `no-store`. `/api/worldbank` passes `public, max-age=86400`. */
  cacheControl?: string;
  headers?: Record<string, string>;
}

/** Security headers for a Function response: nosniff, referrer policy, no-store unless told otherwise. */
export function securityHeaders(opts: ResponseOptions = {}): Headers {
  const h = new Headers(BASE_HEADERS);
  h.set('cache-control', opts.cacheControl ?? 'no-store');
  for (const [k, v] of Object.entries(opts.headers ?? {})) h.set(k, v);
  return h;
}

export function json(status: number, body: unknown, opts: ResponseOptions = {}): Response {
  const headers = securityHeaders(opts);
  headers.set('content-type', 'application/json; charset=utf-8');
  return new Response(JSON.stringify(body), { status, headers });
}

/** `{ error: <code> }` only: no stack, no env name, no value, nothing from the request. */
export function errorResponse(status: number, code: string, opts: ResponseOptions = {}): Response {
  return json(status, { error: code }, opts);
}

export function methodNotAllowed(allow: readonly string[]): Response {
  return errorResponse(405, 'method_not_allowed', { headers: { allow: allow.join(', ') } });
}

export function rateLimited(retryAfterSeconds: number): Response {
  return errorResponse(429, 'rate_limited', { headers: { 'retry-after': String(Math.max(1, Math.ceil(retryAfterSeconds))) } });
}

export type BodyResult<T> = { ok: true; data: T } | { ok: false; response: Response };

/**
 * Read a JSON body with the checks that must come before any work: `application/json` (415), size cap by
 * `Content-Length` and by the bytes actually read (413), valid JSON (400), then the strict zod schema (400).
 */
export async function readJsonBody<T>(req: Request, schema: ZodType<T>, maxBytes: number): Promise<BodyResult<T>> {
  const type = (req.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  if (type !== 'application/json') return { ok: false, response: errorResponse(415, 'unsupported_media_type') };
  const declared = Number(req.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, response: errorResponse(413, 'payload_too_large') };

  let bytes: Uint8Array;
  try {
    bytes = await readCapped(req, maxBytes);
  } catch (e) {
    if (e instanceof TooLargeError) return { ok: false, response: errorResponse(413, 'payload_too_large') };
    return { ok: false, response: errorResponse(400, 'bad_request') };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return { ok: false, response: errorResponse(400, 'bad_json') };
  }
  const checked = schema.safeParse(parsed);
  if (!checked.success) return { ok: false, response: errorResponse(400, 'invalid_request') };
  return { ok: true, data: checked.data };
}

class TooLargeError extends Error {}

async function readCapped(req: Request, maxBytes: number): Promise<Uint8Array> {
  if (req.body === null) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new TooLargeError();
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/**
 * `Origin` must equal the site URL exactly (Netlify's `URL` variable; no trailing slash, no `null`).
 * `siteUrl` is passed in so the helper stays pure.
 */
export function originMatches(req: Request, siteUrl: string | undefined): boolean {
  const origin = req.headers.get('origin');
  if (origin === null || siteUrl === undefined || siteUrl === '') return false;
  return origin === siteUrl.replace(/\/+$/, '') && !origin.endsWith('/');
}

const REDACT = /^(authorization|x-api-key|cookie|set-cookie|proxy-authorization)$/i;

/** Header names and values safe to log: the credential-bearing headers are dropped. */
export function loggableHeaders(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, name) => {
    if (!REDACT.test(name)) out[name] = value;
  });
  return out;
}
