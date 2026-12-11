import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  errorResponse,
  json,
  loggableHeaders,
  methodNotAllowed,
  originMatches,
  rateLimited,
  readJsonBody,
  securityHeaders,
} from '../../../netlify/functions/_lib/http.ts';

const schema = z.strictObject({ a: z.number() });
const post = (body: string, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  new Request('http://x/api/x', { method: 'POST', body, headers });

describe('response helpers', () => {
  it('sets nosniff, a referrer policy and no-store by default', async () => {
    const r = json(200, { ok: true });
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('content-type')).toContain('application/json');
    expect(await r.json()).toEqual({ ok: true });
  });
  it('lets /api/worldbank choose its cache header', () => {
    expect(securityHeaders({ cacheControl: 'public, max-age=86400' }).get('cache-control')).toBe('public, max-age=86400');
  });
  it('error bodies hold only a code', async () => {
    const r = errorResponse(503, 'not_configured');
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: 'not_configured' });
  });
  it('405 and 429 carry Allow and Retry-After', () => {
    expect(methodNotAllowed(['GET', 'POST']).headers.get('allow')).toBe('GET, POST');
    expect(rateLimited(0.2).headers.get('retry-after')).toBe('1');
    expect(rateLimited(12).status).toBe(429);
  });
});

describe('readJsonBody', () => {
  it('parses a valid body', async () => {
    const r = await readJsonBody(post('{"a":1}'), schema, 100);
    expect(r).toEqual({ ok: true, data: { a: 1 } });
  });
  it('415 for another content type', async () => {
    const r = await readJsonBody(post('a=1', { 'content-type': 'application/x-www-form-urlencoded' }), schema, 100);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(415);
  });
  it('413 by the declared length and by the bytes actually read (a lying Content-Length)', async () => {
    const big = JSON.stringify({ a: 1, pad: 'x'.repeat(200) });
    const declared = await readJsonBody(post(big, { 'content-type': 'application/json', 'content-length': String(big.length) }), schema, 100);
    if (declared.ok) throw new Error('expected a refusal');
    expect(declared.response.status).toBe(413);
    const lying = await readJsonBody(post(big, { 'content-type': 'application/json', 'content-length': '5' }), schema, 100);
    if (lying.ok) throw new Error('expected a refusal');
    expect(lying.response.status).toBe(413);
  });
  it('accepts exactly the cap and refuses cap + 1', async () => {
    const body = '{"a":1}';
    expect((await readJsonBody(post(body), schema, body.length)).ok).toBe(true);
    const over = await readJsonBody(post(body), schema, body.length - 1);
    if (over.ok) throw new Error('expected a refusal');
    expect(over.response.status).toBe(413);
  });
  it('400 for bad JSON, invalid UTF-8 and a schema miss (extra keys included)', async () => {
    for (const body of ['{nope', '{"a":"x"}', '{"a":1,"extra":true}']) {
      const r = await readJsonBody(post(body), schema, 100);
      if (r.ok) throw new Error('expected a refusal');
      expect(r.response.status).toBe(400);
    }
    const bad = new Request('http://x/', { method: 'POST', body: new Uint8Array([0x7b, 0xff, 0x7d]), headers: { 'content-type': 'application/json' } });
    const r = await readJsonBody(bad, schema, 100);
    if (r.ok) throw new Error('expected a refusal');
    expect(r.response.status).toBe(400);
  });
});

describe('originMatches', () => {
  const site = 'https://mise.example';
  const req = (origin?: string) => new Request('http://x/', { method: 'POST', headers: origin === undefined ? {} : { origin } });
  it('accepts only the exact site origin', () => {
    expect(originMatches(req('https://mise.example'), site)).toBe(true);
    expect(originMatches(req('https://mise.example'), 'https://mise.example/')).toBe(true);
    for (const o of [undefined, 'null', 'http://mise.example', 'https://mise.example:8443', 'https://mise.example/', 'https://evil.example']) {
      expect(originMatches(req(o), site)).toBe(false);
    }
    expect(originMatches(req('https://mise.example'), undefined)).toBe(false);
  });
});

describe('loggableHeaders', () => {
  it('drops credential-bearing headers', () => {
    const h = new Headers({ authorization: 'Bearer abc', 'x-api-key': 'k', cookie: 'c=1', accept: 'x' });
    expect(loggableHeaders(h)).toEqual({ accept: 'x' });
  });
});
