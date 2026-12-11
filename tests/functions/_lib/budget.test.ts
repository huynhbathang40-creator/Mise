import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  budgetKey,
  dailyLimit,
  estimateReserve,
  readSpentToday,
  reserve,
  settledTokens,
  utcDate,
} from '../../../netlify/functions/_lib/budget.ts';
import type { CasStore } from '../../../netlify/functions/_lib/blobs.ts';
import { brokenStore, startLocalBlobs } from './blobs-server.ts';
import type { LocalBlobs } from './blobs-server.ts';

let blobs: LocalBlobs;
beforeAll(async () => {
  blobs = await startLocalBlobs();
});
afterAll(async () => {
  await blobs.stop();
});

/** An in-memory store with atomic conditional writes, like the hosted service. */
function atomicStore(): CasStore {
  const data = new Map<string, { value: unknown; version: number }>();
  return {
    async read(key) {
      const hit = data.get(key);
      await new Promise((r) => setTimeout(r, 1));
      return hit === undefined ? null : { value: hit.value, etag: String(hit.version) };
    },
    async write(key, value, when) {
      const hit = data.get(key);
      if ('onlyIfNew' in when ? hit !== undefined : hit === undefined || String(hit.version) !== when.onlyIfMatch) return false;
      data.set(key, { value, version: (hit?.version ?? 0) + 1 });
      return true;
    },
  };
}

const DAY = new Date('2026-12-11T10:00:00Z');
let n = 0;
/** A fresh store per test, so counters never leak between tests. */
const fresh = () => blobs.cas(`budget-test-${n++}`);

describe('token accounting (D20)', () => {
  it('counts cache reads at 10 percent and rounds up', () => {
    expect(settledTokens({ input_tokens: 1000, cache_creation_input_tokens: 200, cache_read_input_tokens: 5000, output_tokens: 300 })).toBe(2000);
    expect(settledTokens({ input_tokens: 0, cache_read_input_tokens: 5, output_tokens: 0 })).toBe(1); // 0.5 -> 1
    expect(settledTokens({ input_tokens: 10, cache_read_input_tokens: 7, output_tokens: 0 })).toBe(11); // 10.7 -> 11
    expect(settledTokens({ input_tokens: 3, cache_read_input_tokens: 10, output_tokens: 4 })).toBe(8); // 3+1+4, no float drift
  });
  it('treats null and missing fields as zero', () => {
    expect(settledTokens({ input_tokens: null, output_tokens: 7, cache_read_input_tokens: null })).toBe(7);
    expect(settledTokens({})).toBe(0);
  });
  it('estimates the reservation as ceil(bytes/3) + max_tokens', () => {
    expect(estimateReserve(3000, 1024)).toBe(2024);
    expect(estimateReserve(10, 100)).toBe(104);
    expect(() => estimateReserve(-1, 10)).toThrow(RangeError);
  });
  it('names the counters by UTC date: store budget, key <name>/<date>', () => {
    expect(budgetKey('insights', new Date('2026-12-11T23:59:59Z'))).toBe('insights/2026-12-11');
    expect(budgetKey('agents', new Date('2026-12-12T00:00:00Z'))).toBe('agents/2026-12-12');
    expect(utcDate(new Date('2026-12-11T23:30:00-05:00'))).toBe('2026-12-12');
  });
  it('defaults to 100k and 300k, and honours the env override', () => {
    expect(dailyLimit('insights')).toBe(100_000);
    expect(dailyLimit('agents')).toBe(300_000);
    process.env.INSIGHTS_DAILY_TOKEN_BUDGET = '5000';
    process.env.AGENTS_DAILY_TOKEN_BUDGET = 'not-a-number';
    try {
      expect(dailyLimit('insights')).toBe(5000);
      expect(dailyLimit('agents')).toBe(300_000);
    } finally {
      delete process.env.INSIGHTS_DAILY_TOKEN_BUDGET;
      delete process.env.AGENTS_DAILY_TOKEN_BUDGET;
    }
  });
});

describe('reserve then settle', () => {
  it('reserves, then replaces the reservation with the real usage', async () => {
    const store = fresh();
    const res = await reserve('insights', 2000, { store, now: DAY });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(await readSpentToday('insights', { store, now: DAY })).toBe(2000);
    const settled = await res.reservation.settle({ input_tokens: 500, output_tokens: 120, cache_read_input_tokens: 1000 });
    expect(settled).toEqual({ settled: true, counted: 720 });
    expect(await readSpentToday('insights', { store, now: DAY })).toBe(720);
  });

  it('settle is idempotent', async () => {
    const store = fresh();
    const res = await reserve('agents', 1000, { store, now: DAY });
    if (!res.ok) throw new Error('reserve failed');
    await res.reservation.settle({ input_tokens: 100, output_tokens: 100 });
    await res.reservation.settle({ input_tokens: 9999, output_tokens: 9999 });
    expect(await readSpentToday('agents', { store, now: DAY })).toBe(200);
  });

  it('keeps the reservation counted when the usage is unknown (fails safe)', async () => {
    const store = fresh();
    const res = await reserve('agents', 4000, { store, now: DAY });
    if (!res.ok) throw new Error('reserve failed');
    expect(await res.reservation.settle(null)).toEqual({ settled: false, counted: 4000 });
    expect(await readSpentToday('agents', { store, now: DAY })).toBe(4000);
  });

  it('refuses at the limit and leaves the counter alone (hard stop)', async () => {
    const store = fresh();
    const a = await reserve('insights', 60_000, { store, now: DAY, limit: 100_000 });
    const b = await reserve('insights', 40_001, { store, now: DAY, limit: 100_000 });
    const c = await reserve('insights', 40_000, { store, now: DAY, limit: 100_000 });
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, reason: 'over_budget', used: 60_000, limit: 100_000 });
    expect(c.ok).toBe(true); // exactly reaching the limit is allowed
    expect(await readSpentToday('insights', { store, now: DAY })).toBe(100_000);
    expect(await reserve('insights', 1, { store, now: DAY, limit: 100_000 })).toMatchObject({ ok: false, reason: 'over_budget' });
  });

  it('a first reservation larger than the whole budget is refused', async () => {
    const store = fresh();
    expect(await reserve('insights', 100_001, { store, now: DAY })).toMatchObject({ ok: false, reason: 'over_budget' });
    expect(await readSpentToday('insights', { store, now: DAY })).toBe(0);
  });

  it('a new UTC day is a new counter, and a call crossing midnight settles on the day it reserved on', async () => {
    const store = fresh();
    const late = new Date('2026-12-11T23:59:59Z');
    const res = await reserve('insights', 1000, { store, now: late });
    if (!res.ok) throw new Error('reserve failed');
    const nextDay = new Date('2026-12-12T00:00:05Z');
    expect(await reserve('insights', 10, { store, now: nextDay })).toMatchObject({ ok: true });
    await res.reservation.settle({ input_tokens: 100, output_tokens: 50 });
    expect(await readSpentToday('insights', { store, now: late })).toBe(150);
    expect(await readSpentToday('insights', { store, now: nextDay })).toBe(10);
  });

  it('keeps the two counters separate', async () => {
    const store = fresh();
    await reserve('insights', 500, { store, now: DAY });
    expect(await readSpentToday('agents', { store, now: DAY })).toBe(0);
  });

  it('never lets concurrent callers exceed the limit (compare-and-set)', async () => {
    // The local BlobsServer checks If-Match and writes in separate awaits, so it is not atomic under parallel writers
    // (found by running this test against it); the hosted service's conditional writes are. This store is atomic, and its
    // reads yield to the event loop, so every caller reads the same version before any of them writes.
    const store = atomicStore();
    const results = await Promise.all(Array.from({ length: 16 }, () => reserve('insights', 1000, { store, now: DAY, limit: 8000 })));
    const granted = results.filter((r) => r.ok).length;
    const used = await readSpentToday('insights', { store, now: DAY });
    expect(granted).toBeGreaterThan(0);
    expect(used).toBe(granted * 1000);
    expect(used).toBeLessThanOrEqual(8000);
    for (const r of results) if (!r.ok) expect(['over_budget', 'contention']).toContain(r.reason);
  });

  it('fails closed when Blobs is down', async () => {
    expect(await reserve('insights', 100, { store: brokenStore, now: DAY })).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(await readSpentToday('insights', { store: brokenStore, now: DAY })).toBeNull();
  });

  it('fails closed on a damaged counter instead of resetting it', async () => {
    const store = fresh();
    expect(await store.write('insights/2026-12-11', { used: 'lots' }, { onlyIfNew: true })).toBe(true);
    expect(await reserve('insights', 10, { store, now: DAY })).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('refuses after 5 lost races (contention) rather than looping', async () => {
    let reads = 0;
    const racing: CasStore = {
      async read() {
        reads++;
        return { value: { used: 0 }, etag: `e${reads}` };
      },
      async write() {
        return false; // somebody always wins
      },
    };
    expect(await reserve('insights', 10, { store: racing, now: DAY })).toMatchObject({ ok: false, reason: 'contention' });
    expect(reads).toBe(5);
  });

  it('a failing settle keeps the reservation counted', async () => {
    let failWrites = false;
    const inner = fresh();
    const flaky: CasStore = {
      read: (k) => inner.read(k),
      write: (k, v, w) => (failWrites ? Promise.reject(new Error('down')) : inner.write(k, v, w)),
    };
    const res = await reserve('agents', 700, { store: flaky, now: DAY });
    if (!res.ok) throw new Error('reserve failed');
    failWrites = true;
    expect(await res.reservation.settle({ input_tokens: 1, output_tokens: 1 })).toEqual({ settled: false, counted: 700 });
    expect(await readSpentToday('agents', { store: inner, now: DAY })).toBe(700);
  });

  it('rejects a non-positive reservation', async () => {
    await expect(reserve('insights', 0, { store: fresh(), now: DAY })).rejects.toThrow(RangeError);
    await expect(reserve('insights', 1.5, { store: fresh(), now: DAY })).rejects.toThrow(RangeError);
  });
});
