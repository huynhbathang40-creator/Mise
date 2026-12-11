// Daily token budgets in Netlify Blobs: reserve before the call, settle after it (D15, D20, docs/07, docs/08 §5.11).
// Owner: netlify-engineer.
//   store `budget`, keys `insights/<UTC date>` (default 100,000) and `agents/<UTC date>` (default 300,000).
//   Value `{ used }`: tokens settled plus tokens reserved by calls in flight. Strong reads, `onlyIfMatch` writes.
// Rules:
//  - reserve = ceil(input bytes / 3) + max_tokens, at the full estimate (no cache discount before the call).
//  - over budget, a lost race 5 times in a row, or any Blobs error: refuse (fail closed). Insights answer
//    `{ fallback: true }`, the console answers 429.
//  - settle replaces the reservation with the real usage (D20): input + cache_creation + 0.1 x cache_read + output,
//    rounded up, the same for both counters. A refused (`stop_reason: "refusal"`) call is settled like any other.
//  - no usage known (crash, 60 s cut): the reservation stays counted, which fails safe.
import { intEnv } from './env.ts';
import { strongStore } from './blobs.ts';
import type { CasStore } from './blobs.ts';

export const BUDGET_STORE = 'budget';
export const MAX_CAS_ATTEMPTS = 5;

export type BudgetName = 'insights' | 'agents';

const DEFAULTS: Record<BudgetName, { env: string; tokens: number }> = {
  insights: { env: 'INSIGHTS_DAILY_TOKEN_BUDGET', tokens: 100_000 },
  agents: { env: 'AGENTS_DAILY_TOKEN_BUDGET', tokens: 300_000 },
};

/** The Anthropic `usage` fields the counters use. Extra fields are ignored; null and missing count as 0. */
export interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export type ReserveRefusal = 'over_budget' | 'contention' | 'unavailable';

export type ReserveResult =
  | { ok: true; reservation: Reservation }
  | { ok: false; reason: ReserveRefusal; used?: number; limit: number };

export interface SettleResult {
  settled: boolean;
  /** Tokens counted for this call after settling (the reservation when `settled` is false). */
  counted: number;
}

export interface Reservation {
  readonly name: BudgetName;
  /** Blobs key, fixed at reserve time: a call that crosses midnight settles on the day it reserved on. */
  readonly key: string;
  readonly reserved: number;
  readonly limit: number;
  /** Replace the reservation with the real usage. Idempotent: a second call does nothing. Never throws. */
  settle(usage: UsageLike | null | undefined): Promise<SettleResult>;
}

export interface BudgetOptions {
  /** Tests inject a store (built from the local `BlobsServer`); production uses the `budget` store. */
  store?: CasStore;
  now?: Date;
  /** Overrides the env value and the default. */
  limit?: number;
}

/** `YYYY-MM-DD` in UTC. */
export function utcDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function budgetKey(name: BudgetName, now: Date = new Date()): string {
  return `${name}/${utcDate(now)}`;
}

export function dailyLimit(name: BudgetName): number {
  const d = DEFAULTS[name];
  return intEnv(d.env, d.tokens);
}

/** Reservation before a call: `ceil(bytes / 3) + max_tokens`. */
export function estimateReserve(inputBytes: number, maxTokens: number): number {
  if (!Number.isFinite(inputBytes) || inputBytes < 0 || !Number.isFinite(maxTokens) || maxTokens < 0) {
    throw new RangeError('inputBytes and maxTokens must be non-negative finite numbers');
  }
  return Math.ceil(inputBytes / 3) + Math.ceil(maxTokens);
}

/** D20: `input + cache_creation + 0.1 x cache_read + output`, rounded up. */
export function settledTokens(usage: UsageLike): number {
  const n = (v: number | null | undefined) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const exact =
    n(usage.input_tokens) +
    n(usage.cache_creation_input_tokens) +
    0.1 * n(usage.cache_read_input_tokens) +
    n(usage.output_tokens);
  // 0.1 x an integer can land a hair above an integer in floating point; round to 6 places before the ceiling.
  return Math.ceil(Math.round(exact * 1e6) / 1e6);
}

function readUsed(value: unknown): number | null {
  if (typeof value === 'object' && value !== null && 'used' in value) {
    const used = (value as { used: unknown }).used;
    if (typeof used === 'number' && Number.isFinite(used) && used >= 0) return used;
  }
  return null;
}

/** Apply `change` to the counter with a compare-and-set loop. Returns the new `used`, or a refusal. */
async function casUpdate(
  store: CasStore,
  key: string,
  change: (used: number) => { next: number } | { refuse: 'over_budget' },
): Promise<{ ok: true; before: number; after: number } | { ok: false; reason: ReserveRefusal; used?: number }> {
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const hit = await store.read(key);
    let used = 0;
    if (hit !== null) {
      const parsed = readUsed(hit.value);
      if (parsed === null) return { ok: false, reason: 'unavailable' }; // a damaged counter is never reset silently
      used = parsed;
    }
    const decision = change(used);
    if ('refuse' in decision) return { ok: false, reason: decision.refuse, used };
    const written = await store.write(
      key,
      { used: decision.next },
      hit === null ? { onlyIfNew: true } : { onlyIfMatch: hit.etag },
    );
    if (written) return { ok: true, before: used, after: decision.next };
  }
  return { ok: false, reason: 'contention' };
}

/**
 * Reserve `tokens` against today's counter. Fails closed: over budget, 5 lost races or a Blobs error all refuse.
 * The caller must call `reservation.settle(usage)` when the call ends (in `waitUntil` or a `finally`).
 */
export async function reserve(name: BudgetName, tokens: number, opts: BudgetOptions = {}): Promise<ReserveResult> {
  const limit = opts.limit ?? dailyLimit(name);
  if (!Number.isInteger(tokens) || tokens <= 0) throw new RangeError('reserve needs a positive integer token count');
  const key = budgetKey(name, opts.now);
  let store: CasStore;
  try {
    store = opts.store ?? strongStore(BUDGET_STORE);
  } catch {
    return { ok: false, reason: 'unavailable', limit };
  }

  let outcome;
  try {
    outcome = await casUpdate(store, key, (used) =>
      used + tokens > limit ? { refuse: 'over_budget' } : { next: used + tokens },
    );
  } catch {
    return { ok: false, reason: 'unavailable', limit };
  }
  if (!outcome.ok) {
    return outcome.used === undefined
      ? { ok: false, reason: outcome.reason, limit }
      : { ok: false, reason: outcome.reason, used: outcome.used, limit };
  }

  let done: SettleResult | null = null;
  const reservation: Reservation = {
    name,
    key,
    reserved: tokens,
    limit,
    async settle(usage) {
      if (done !== null) return done;
      if (usage === null || usage === undefined) return { settled: false, counted: tokens };
      const actual = settledTokens(usage);
      try {
        const res = await casUpdate(store, key, (used) => ({ next: Math.max(0, used - tokens + actual) }));
        done = res.ok ? { settled: true, counted: actual } : { settled: false, counted: tokens };
      } catch {
        done = { settled: false, counted: tokens }; // the reservation stays counted: fails safe
      }
      return done;
    },
  };
  return { ok: true, reservation };
}

/** Read today's counter without changing it (the console header shows "spent today"). `null` on any error. */
export async function readSpentToday(name: BudgetName, opts: BudgetOptions = {}): Promise<number | null> {
  try {
    const store = opts.store ?? strongStore(BUDGET_STORE);
    const hit = await store.read(budgetKey(name, opts.now));
    return hit === null ? 0 : readUsed(hit.value);
  } catch {
    return null;
  }
}
