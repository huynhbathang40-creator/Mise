// Shared plumbing for the Agent Console routes (docs/08 AC1.1, AC1.2, AC1.6, AC1.7). Owner: agent-console-engineer.
import { randomBytes } from 'node:crypto';
import type { Anthropic } from './anthropic.ts';
import type { AgentsIndex } from './agents.ts';
import type { ConsoleStores } from './console-store.ts';
import type { Gh } from './github.ts';
import { errorResponse, rateLimited } from './http.ts';
import { checkRateLimit } from './ratelimit.ts';
import { utcDate } from './budget.ts';
import type { UsageLike } from './budget.ts';

/** Everything a console route needs from the outside world; production builds it per request, tests inject fakes. */
export interface ConsoleDeps {
  stores: ConsoleStores;
  agents: AgentsIndex;
  /** Lazily built so a missing GITHUB_TOKEN only fails the routes that need it. */
  github: () => Gh;
  /** Lazily built: `createAgentClient()` (ANTHROPIC_AGENT_KEY only). */
  anthropic: () => Anthropic;
  now: () => Date;
  /** Netlify `context.waitUntil`, when available. */
  waitUntil?: (p: Promise<unknown>) => void;
  /** Starts `job-background` (production: POST to `${URL}/.netlify/functions/job-background`). */
  startBackground?: (body: { jobId: string; runToken: string }) => Promise<boolean>;
}

/** 16 random bytes, base64url: 22 characters (session and job ids). */
export function newId(): string {
  return randomBytes(16).toString('base64url');
}

/** 32 random bytes, base64url: 43 characters (job run tokens, docs/08 §3.1). */
export function newRunToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Per-user Blobs counter after `requireOwner` (AC1.1). Returns a 429 Response or null. */
export async function routeLimit(
  deps: ConsoleDeps,
  scope: string,
  sub: string,
  limit: number,
  windowSeconds: number,
  strict = false,
): Promise<Response | null> {
  const r = await checkRateLimit({
    scope,
    subject: sub,
    limit,
    windowSeconds,
    store: deps.stores.ratelimit,
    now: deps.now(),
    strict,
  });
  if (r.allowed) return null;
  return r.reason === 'unavailable' ? errorResponse(503, 'store_unavailable') : rateLimited(r.retryAfterSeconds);
}

/**
 * "Looks like data" refusal (AC1.6, heuristic): >= 20 lines where >= 80 % share the same count (>= 2) of one
 * separator. Catches a pasted CSV before any model call; it is not a guarantee.
 */
export function looksLikeData(text: string): boolean {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 20) return false;
  for (const sep of [',', ';', '\t', '|']) {
    const counts = new Map<number, number>();
    for (const l of lines) {
      const n = l.split(sep).length - 1;
      if (n >= 2) counts.set(n, (counts.get(n) ?? 0) + 1);
    }
    const best = Math.max(0, ...counts.values());
    if (best >= 0.8 * lines.length) return true;
  }
  return false;
}

export interface UsageEntry {
  route: 'chat' | 'job';
  agent: string;
  modelId: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  counted: number;
  ref: string;
}

/** Per-call usage log (AC1.7): counts and ids only, never message text, tool input or file content. */
export async function logUsage(deps: ConsoleDeps, entry: UsageEntry): Promise<void> {
  const now = deps.now();
  const key = `agents/${utcDate(now)}/${now.toISOString()}-${randomBytes(4).toString('hex')}`;
  try {
    await deps.stores.usage.write(key, entry, { onlyIfNew: true });
  } catch {
    /* the log is best effort; the budget counter is the control */
  }
}

export function usageNumbers(u: UsageLike | null | undefined) {
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    input: n(u?.input_tokens),
    output: n(u?.output_tokens),
    cacheRead: n(u?.cache_read_input_tokens),
    cacheWrite: n(u?.cache_creation_input_tokens),
  };
}

/** Monthly total of settled console tokens (store `usage`, key `month/<YYYY-MM>`), for "this month" in the header. */
export async function addMonthTokens(deps: ConsoleDeps, counted: number): Promise<void> {
  const key = `month/${utcDate(deps.now()).slice(0, 7)}`;
  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const hit = await deps.stores.usage.read(key);
      const before = (hit?.value as { tokens?: unknown } | undefined)?.tokens;
      const tokens = (typeof before === 'number' ? before : 0) + counted;
      const ok = await deps.stores.usage.write(key, { tokens }, hit ? { onlyIfMatch: hit.etag } : { onlyIfNew: true });
      if (ok) return;
    }
  } catch {
    /* display only: the daily budget is the control */
  }
}

export async function monthTokens(deps: ConsoleDeps): Promise<number | null> {
  try {
    const hit = await deps.stores.usage.read(`month/${utcDate(deps.now()).slice(0, 7)}`);
    const tokens = (hit?.value as { tokens?: unknown } | undefined)?.tokens;
    return hit === null ? 0 : typeof tokens === 'number' ? Math.max(0, Math.round(tokens)) : null;
  } catch {
    return null;
  }
}

/** Path segments after a fixed prefix: `/api/agents/jobs/abc/cancel` -> ['abc', 'cancel']. */
export function routeParts(req: Request, prefix: string): string[] | null {
  const path = new URL(req.url).pathname.replace(/\/+$/, '');
  if (path !== prefix && !path.startsWith(`${prefix}/`)) return null;
  return path.slice(prefix.length).split('/').filter(Boolean);
}
