// POST /api/insights (same origin only; ADR 0001, docs/08 §5.13). Owner: frontend-engineer in the build contract; written by
// insight-writer in Phase B so the insights flow works end to end (handed back in the Handoff).
// Rules: the body is the exact string the "What we send" panel showed; no `Authorization` header and no cookies (the endpoint
// is anonymous, D19); a reply is accepted only if it matches the contract schema; every failure becomes a result, not a throw,
// because insights always have a template to fall back to.
import { insightReplySchema } from '../../contracts/insight.ts';
import type { InsightReply } from '../../contracts/insight.ts';

export type InsightsResult =
  | { kind: 'reply'; reply: Extract<InsightReply, { insights: unknown }> }
  /** Budget used up, a refusal, an error after the Sonnet fallback, or nothing valid: show templates. */
  | { kind: 'fallback' }
  | { kind: 'rate_limited'; retryAfterSeconds: number }
  | { kind: 'offline' }
  | { kind: 'error' };

export async function postInsights(body: string, signal?: AbortSignal): Promise<InsightsResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { kind: 'offline' };
  let res: Response;
  try {
    res = await fetch('/api/insights', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      ...(signal ? { signal } : {}),
    });
  } catch {
    return { kind: 'offline' };
  }
  if (res.status === 429) {
    const after = Number(res.headers.get('retry-after'));
    return {
      kind: 'rate_limited',
      retryAfterSeconds: Number.isFinite(after) && after > 0 ? after : 60,
    };
  }
  if (!res.ok) return { kind: 'error' };
  let raw: unknown;
  try {
    raw = await res.json();
  } catch {
    return { kind: 'error' };
  }
  const parsed = insightReplySchema.safeParse(raw);
  if (!parsed.success) return { kind: 'error' };
  return 'insights' in parsed.data ? { kind: 'reply', reply: parsed.data } : { kind: 'fallback' };
}
