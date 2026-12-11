// Per-key fixed-window rate limit in Netlify Blobs (docs/07, docs/08 §5.11). Owner: netlify-engineer.
// The Free plan has only 2 `config.rateLimit` rules (they go on /api/insights and /api/agents/chat), so every other
// route uses this counter: /api/worldbank per IP, the console routes per user.
//   store `ratelimit`, key `<scope>/<subject hash>`; value `{ start, count }` (one key per subject and scope, so the
//   store does not grow with time). Strict mode reads strongly and writes with `onlyIfMatch`; lossy mode is
//   a plain read-then-write for cheap read routes. Fail closed: a Blobs error denies (unless `failOpen`).
import { createHmac } from 'node:crypto';
import type { Context } from '@netlify/functions';
import { strongStore } from './blobs.ts';
import { readEnv } from './env.ts';
import type { CasStore } from './blobs.ts';

export const RATELIMIT_STORE = 'ratelimit';

export interface RateLimitOptions {
  /** Counter family, no `/`: `wb`, `agents-list`, ... */
  scope: string;
  /** What is limited: an IP address, or a user id. Hashed before it becomes a key. */
  subject: string;
  /** Requests allowed per window. */
  limit: number;
  windowSeconds: number;
  store?: CasStore;
  now?: Date;
  /** Default true: compare-and-set. `false` = lossy counter for read routes. */
  strict?: boolean;
  failOpen?: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
  /** `limited` (over the limit), `unavailable` (Blobs error or contention), or absent when allowed. */
  reason?: 'limited' | 'unavailable';
}

const MAX_ATTEMPTS = 5;

export const MIN_SALT_LENGTH = 16;

/**
 * A short stable keyed hash (HMAC-SHA256 with the secret `RATE_LIMIT_SALT`), so raw IP addresses never become Blobs keys or
 * log lines and the key cannot be reversed by hashing all IPv4 addresses (security review L3). Fail-safe: with no salt (or
 * one shorter than 16 characters) it throws and `checkRateLimit` answers `unavailable` (deny), never an unsalted hash.
 */
export function hashSubject(subject: string, salt: string | undefined = readEnv('RATE_LIMIT_SALT')): string {
  if (salt === undefined || salt.length < MIN_SALT_LENGTH) throw new MissingSaltError();
  return createHmac('sha256', salt).update(subject).digest('hex').slice(0, 24);
}

export class MissingSaltError extends Error {
  constructor() {
    super(`RATE_LIMIT_SALT is not set or shorter than ${MIN_SALT_LENGTH} characters`);
    this.name = 'MissingSaltError';
  }
}

/**
 * The caller's address. `context.ip` is set by Netlify; the Netlify header is the fallback. `X-Forwarded-For` is
 * never trusted (a client can forge it). Returns `'unknown'` (one shared bucket) when nothing is available.
 */
export function clientIp(req: Request, context?: Pick<Context, 'ip'>): string {
  const fromContext = context?.ip;
  if (typeof fromContext === 'string' && fromContext !== '') return fromContext;
  const header = req.headers.get('x-nf-client-connection-ip');
  return header !== null && header.trim() !== '' ? header.trim() : 'unknown';
}

interface Window {
  start: number;
  count: number;
}

function readWindow(value: unknown): Window | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  return typeof v.start === 'number' && typeof v.count === 'number' && v.count >= 0
    ? { start: v.start, count: v.count }
    : null;
}

export async function checkRateLimit(opts: RateLimitOptions): Promise<RateLimitResult> {
  if (!/^[a-z0-9-]{1,32}$/.test(opts.scope)) throw new RangeError('scope must be 1-32 chars of a-z, 0-9, -');
  if (!Number.isInteger(opts.limit) || opts.limit <= 0 || !Number.isInteger(opts.windowSeconds) || opts.windowSeconds <= 0) {
    throw new RangeError('limit and windowSeconds must be positive integers');
  }
  const nowMs = (opts.now ?? new Date()).getTime();
  const unavailable = (): RateLimitResult =>
    opts.failOpen === true
      ? { allowed: true, remaining: 0, retryAfterSeconds: 0 }
      : { allowed: false, remaining: 0, retryAfterSeconds: opts.windowSeconds, reason: 'unavailable' };
  try {
    const key = `${opts.scope}/${hashSubject(opts.subject)}`;
    const store = opts.store ?? strongStore(RATELIMIT_STORE);
    const strict = opts.strict !== false;
    for (let attempt = 0; attempt < (strict ? MAX_ATTEMPTS : 1); attempt++) {
      const hit = await store.read(key);
      const current = hit === null ? null : readWindow(hit.value);
      const fresh = current === null || nowMs - current.start >= opts.windowSeconds * 1000;
      const window: Window = fresh ? { start: nowMs, count: 0 } : (current as Window);
      const retryAfter = Math.max(1, Math.ceil((window.start + opts.windowSeconds * 1000 - nowMs) / 1000));
      if (window.count >= opts.limit) {
        return { allowed: false, remaining: 0, retryAfterSeconds: retryAfter, reason: 'limited' };
      }
      const next: Window = { start: window.start, count: window.count + 1 };
      const written = await store.write(key, next, hit === null ? { onlyIfNew: true } : { onlyIfMatch: hit.etag });
      if (written) return { allowed: true, remaining: opts.limit - next.count, retryAfterSeconds: retryAfter };
    }
    return unavailable();
  } catch (error) {
    if (error instanceof MissingSaltError) console.error('rate limit: RATE_LIMIT_SALT is missing or too short; denying');
    return unavailable();
  }
}
