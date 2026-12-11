import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MissingSaltError, checkRateLimit, clientIp, hashSubject } from '../../../netlify/functions/_lib/ratelimit.ts';
import { brokenStore, startLocalBlobs } from './blobs-server.ts';
import type { LocalBlobs } from './blobs-server.ts';

let blobs: LocalBlobs;
beforeAll(async () => {
  blobs = await startLocalBlobs();
});
afterAll(async () => {
  await blobs.stop();
});

const T0 = new Date('2026-12-11T10:00:00Z');
const at = (s: number) => new Date(T0.getTime() + s * 1000);
let n = 0;
const fresh = () => blobs.cas(`rl-test-${n++}`);
const base = { scope: 'wb', limit: 3, windowSeconds: 60 };

describe('Blobs rate limit', () => {
  it('allows up to the limit in a window, then limits with a Retry-After', async () => {
    const store = fresh();
    const r = [];
    for (let i = 0; i < 4; i++) r.push(await checkRateLimit({ ...base, subject: '203.0.113.7', store, now: at(i) }));
    expect(r.map((x) => x.allowed)).toEqual([true, true, true, false]);
    expect(r[0]?.remaining).toBe(2);
    expect(r[3]).toMatchObject({ allowed: false, reason: 'limited', retryAfterSeconds: 57 });
  });

  it('starts a new window after windowSeconds', async () => {
    const store = fresh();
    for (let i = 0; i < 3; i++) await checkRateLimit({ ...base, subject: 'a', store, now: at(i) });
    expect((await checkRateLimit({ ...base, subject: 'a', store, now: at(30) })).allowed).toBe(false);
    expect((await checkRateLimit({ ...base, subject: 'a', store, now: at(61) })).allowed).toBe(true);
  });

  it('counts each subject and each scope separately', async () => {
    const store = fresh();
    for (let i = 0; i < 3; i++) await checkRateLimit({ ...base, subject: 'a', store, now: at(i) });
    expect((await checkRateLimit({ ...base, subject: 'b', store, now: at(4) })).allowed).toBe(true);
    expect((await checkRateLimit({ ...base, scope: 'agents-list', subject: 'a', store, now: at(4) })).allowed).toBe(true);
  });

  it('works in lossy mode', async () => {
    const store = fresh();
    const a = await checkRateLimit({ ...base, subject: 'a', store, now: at(0), strict: false });
    expect(a.allowed).toBe(true);
  });

  it('fails closed when Blobs is down, and open only on request', async () => {
    expect(await checkRateLimit({ ...base, subject: 'a', store: brokenStore, now: T0 })).toMatchObject({ allowed: false, reason: 'unavailable' });
    expect((await checkRateLimit({ ...base, subject: 'a', store: brokenStore, now: T0, failOpen: true })).allowed).toBe(true);
  });

  it('never stores the raw subject: the key is a hash', async () => {
    const store = fresh();
    await checkRateLimit({ ...base, subject: '198.51.100.9', store, now: T0 });
    expect(await store.read('wb/198.51.100.9')).toBeNull();
    expect(await store.read(`wb/${hashSubject('198.51.100.9')}`)).not.toBeNull();
    expect(hashSubject('x')).toMatch(/^[0-9a-f]{24}$/);
  });

  it('salts the key: an unsalted SHA-256 of the IP does not match, and another salt gives another key', () => {
    const ip = '198.51.100.9';
    expect(hashSubject(ip)).not.toBe(createHash('sha256').update(ip).digest('hex').slice(0, 24));
    expect(hashSubject(ip, 'another-salt-0123456789')).not.toBe(hashSubject(ip));
    expect(hashSubject(ip, 'another-salt-0123456789')).toBe(hashSubject(ip, 'another-salt-0123456789'));
  });

  it('fails safe without RATE_LIMIT_SALT (or with a short one): deny, never an unsalted hash', async () => {
    expect(() => hashSubject('x', '')).toThrow(MissingSaltError);
    expect(() => hashSubject('x', 'short')).toThrow(MissingSaltError);
    vi.stubEnv('RATE_LIMIT_SALT', '');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      expect(await checkRateLimit({ ...base, subject: 'a', store: fresh(), now: T0 })).toMatchObject({ allowed: false, reason: 'unavailable' });
      expect(JSON.stringify(log.mock.calls)).not.toContain('vitest-only');
    } finally {
      log.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('validates its inputs', async () => {
    await expect(checkRateLimit({ ...base, scope: 'a/b', subject: 'x', store: fresh() })).rejects.toThrow(RangeError);
    await expect(checkRateLimit({ ...base, limit: 0, subject: 'x', store: fresh() })).rejects.toThrow(RangeError);
  });
});

describe('clientIp', () => {
  const req = (h: Record<string, string>) => new Request('http://x/', { headers: h });
  it('prefers context.ip and ignores X-Forwarded-For', () => {
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }), { ip: '203.0.113.5' })).toBe('203.0.113.5');
    expect(clientIp(req({ 'x-forwarded-for': '1.2.3.4' }))).toBe('unknown');
  });
  it('falls back to the Netlify connection header', () => {
    expect(clientIp(req({ 'x-nf-client-connection-ip': '198.51.100.1' }))).toBe('198.51.100.1');
  });
});
