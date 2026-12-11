// POST /api/insights: phrase insight facts in EN and VI (docs/05, D4, D15, D19, D20). Owner: insight-writer.
// Anonymous by design (D19): an `Authorization` header is ignored and never read or logged. Protected by `config.rateLimit`
// (rule 1 of 2 on the Free plan, per IP) and the daily token budget in Blobs (store `budget`, key `insights/<date>`).
//
// Flow: strict payload schema + 16 KB cap -> reserve budget -> claude-haiku-5-5 (structured output, effort low, cached system
// prompt) -> settle with the real usage (cache reads at 10 %, D20) -> keep only sentences that pass the digit/placeholder rules.
//  - A refusal (`stop_reason: "refusal"`) is settled and ends here with `{ fallback: true }` (D20): no other model is tried.
//  - `Origin` must equal the site URL (403 before the body is read); no cookies or tokens are involved.
//  - Only an error or overload (HTTP 408/409/429/5xx, or no response) goes to claude-sonnet-5-5, once.
//  - Over budget, a missing key, an invalid reply or nothing valid: `{ fallback: true }`, and the app shows its templates.
// Logs hold counts, timings and token use only: never the payload, the reply text, a header or an IP address.
import type { Config } from '@netlify/functions';
import {
  insightPayloadSchema,
  insightReplyFor,
  INSIGHT_PAYLOAD_MAX_BYTES,
} from '../../src/contracts/insight.ts';
import type { InsightPayload } from '../../src/contracts/insight.ts';
import { MODEL_IDS, createInsightsClient } from './_lib/anthropic.ts';
import type { Anthropic } from './_lib/anthropic.ts';
import { estimateReserve, reserve } from './_lib/budget.ts';
import type { ReserveResult, UsageLike } from './_lib/budget.ts';
import { MissingEnvError, readEnv } from './_lib/env.ts';
import { errorResponse, json, methodNotAllowed, originMatches, readJsonBody } from './_lib/http.ts';
import {
  INSIGHT_MAX_TOKENS,
  REPLY_SCHEMA,
  SYSTEM_PROMPT,
  userMessage,
} from './_lib/insights-prompt.ts';
import { sentenceProblems } from '../../src/contracts/insight-rules.ts';

interface RawInsight {
  id: string;
  en: string;
  vi: string;
}

/** Keep the model's insights that are valid in both languages, once per fact id; count the rest. */
function keepValid(
  items: readonly RawInsight[],
  payload: InsightPayload,
): { kept: RawInsight[]; rejected: number } {
  const facts = new Map(payload.facts.map((f) => [f.id, f]));
  const names = payload.columns.map((c) => c.name);
  const seen = new Set<string>();
  const kept: RawInsight[] = [];
  let rejected = 0;
  for (const it of items) {
    const fact = facts.get(it.id);
    if (
      !fact ||
      seen.has(it.id) ||
      sentenceProblems(it.en, fact, names).length + sentenceProblems(it.vi, fact, names).length > 0
    ) {
      rejected++;
      continue;
    }
    seen.add(it.id);
    kept.push({ id: it.id, en: it.en, vi: it.vi });
  }
  return { kept, rejected };
}

type Line = Record<string, string | number | boolean>;

export interface InsightsDeps {
  /** A client for ANTHROPIC_INSIGHTS_KEY; throws `MissingEnvError` when the key is unset. */
  client(): Pick<Anthropic, 'messages'>;
  /** The site URL (Netlify `URL`); the request `Origin` must equal it. */
  siteUrl(): string | undefined;
  reserve(tokens: number): Promise<ReserveResult>;
  now(): number;
  log(line: Line): void;
}

const RETRYABLE = new Set([408, 409, 429, 500, 502, 503, 504, 529]);
const FALLBACK = { fallback: true } as const;

interface Attempt {
  /** `ok`: a reply to check. `refused`: D20, stop. `retry`: error or overload, Sonnet may try. `failed`: stop, templates. */
  outcome: 'ok' | 'refused' | 'retry' | 'failed';
  text?: string;
  tokens: number;
  status?: number;
}

async function attempt(
  deps: InsightsDeps,
  model: string,
  user: string,
  bytes: number,
): Promise<Attempt | { outcome: 'budget'; reason: string }> {
  const booked = await deps.reserve(estimateReserve(bytes, INSIGHT_MAX_TOKENS));
  if (!booked.ok) return { outcome: 'budget', reason: booked.reason };
  const { reservation } = booked;
  try {
    const res = await deps.client().messages.create({
      model,
      max_tokens: INSIGHT_MAX_TOKENS,
      // Haiku 5.5 accepts `disabled` at effort low. Sonnet 5.5 returns a 400 for `disabled`; `between_tools` is its thinking-off form
      // (valid at effort high or below, no other field).
      thinking:
        model === MODEL_IDS.sonnet
          ? { type: 'between_tools' as const }
          : { type: 'disabled' as const },
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: REPLY_SCHEMA } },
    });
    const usage = res.usage as UsageLike;
    const settled = await reservation.settle(usage);
    if (res.stop_reason === 'refusal') return { outcome: 'refused', tokens: settled.counted };
    if (res.stop_reason !== 'end_turn') return { outcome: 'failed', tokens: settled.counted }; // max_tokens and the rest
    const text = res.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    return { outcome: 'ok', text, tokens: settled.counted };
  } catch (e) {
    const status =
      typeof e === 'object' && e !== null && 'status' in e && typeof e.status === 'number'
        ? e.status
        : undefined;
    // An HTTP error answer cost nothing, so release the reservation; a timeout or dropped connection might have, so keep it.
    const settled = await reservation.settle(
      status === undefined ? null : { input_tokens: 0, output_tokens: 0 },
    );
    const retry = status === undefined || RETRYABLE.has(status);
    return {
      outcome: retry ? 'retry' : 'failed',
      tokens: settled.counted,
      ...(status === undefined ? {} : { status }),
    };
  }
}

function parseReply(text: string | undefined): RawInsight[] | null {
  if (text === undefined) return null;
  try {
    const raw: unknown = JSON.parse(text);
    if (
      typeof raw !== 'object' ||
      raw === null ||
      !('insights' in raw) ||
      !Array.isArray(raw.insights)
    )
      return null;
    const out: RawInsight[] = [];
    for (const i of raw.insights as unknown[]) {
      if (typeof i !== 'object' || i === null) continue;
      const { id, en, vi } = i as Record<string, unknown>;
      if (typeof id === 'string' && typeof en === 'string' && typeof vi === 'string')
        out.push({ id, en, vi });
    }
    return out;
  } catch {
    return null;
  }
}

/** The handler with every side effect injected, so tests run it without Netlify or the network. */
export function makeInsightsHandler(deps: InsightsDeps) {
  return async (req: Request): Promise<Response> => {
    const t0 = deps.now();
    if (req.method !== 'POST') return methodNotAllowed(['POST']);
    // Same check as the console Functions (_lib/http.ts), before the body is read: a cross-site page cannot spend the budget.
    if (!originMatches(req, deps.siteUrl())) {
      deps.log({ route: 'insights', outcome: 'forbidden_origin', ms: deps.now() - t0 });
      return errorResponse(403, 'forbidden_origin');
    }

    const body = await readJsonBody(req, insightPayloadSchema, INSIGHT_PAYLOAD_MAX_BYTES);
    if (!body.ok) return body.response;
    const payload: InsightPayload = body.data;
    const user = userMessage(payload);
    const bytes =
      new TextEncoder().encode(SYSTEM_PROMPT).byteLength +
      new TextEncoder().encode(user).byteLength;
    const done = (outcome: string, extra: Line = {}): void =>
      deps.log({
        route: 'insights',
        outcome,
        facts: payload.facts.length,
        ms: deps.now() - t0,
        ...extra,
      });

    try {
      deps.client(); // fail early, and without a reservation, when the key is missing
    } catch (e) {
      done(e instanceof MissingEnvError ? 'no_key' : 'client_error');
      return errorResponse(503, 'unavailable');
    }

    let model: string = MODEL_IDS.haiku;
    let a = await attempt(deps, model, user, bytes);
    if (a.outcome === 'retry') {
      model = MODEL_IDS.sonnet; // errors and overload only (D4); never after a refusal (D20)
      a = await attempt(deps, model, user, bytes);
    }
    if (a.outcome === 'budget') {
      done('budget', { reason: a.reason });
      return json(200, FALLBACK);
    }
    if (a.outcome === 'refused') {
      done('refused', { model, tokens: a.tokens });
      return json(200, FALLBACK);
    }
    if (a.outcome !== 'ok') {
      done(a.outcome === 'retry' ? 'unavailable' : 'failed', {
        model,
        tokens: a.tokens,
        ...(a.status === undefined ? {} : { status: a.status }),
      });
      return json(200, FALLBACK);
    }

    const items = parseReply(a.text);
    if (items === null) {
      done('bad_reply', { model, tokens: a.tokens });
      return json(200, FALLBACK);
    }
    const { kept, rejected } = keepValid(items, payload);
    const reply = { insights: kept };
    // The same contract the browser checks: known ids, only that fact's placeholders, no digit outside a placeholder.
    if (kept.length === 0 || !insightReplyFor(payload).safeParse(reply).success) {
      done('none_valid', { model, tokens: a.tokens, rejected });
      return json(200, FALLBACK);
    }
    done('ok', { model, tokens: a.tokens, kept: kept.length, rejected });
    return json(200, reply);
  };
}

const handler = makeInsightsHandler({
  client: () => createInsightsClient(),
  siteUrl: () => readEnv('URL'),
  reserve: (tokens) => reserve('insights', tokens),
  now: () => Date.now(),
  log: (line) => console.log(JSON.stringify(line)),
});

export default async (req: Request): Promise<Response> => handler(req);

export const config: Config = {
  path: '/api/insights',
  method: 'POST',
  // Rule 1 of the 2 the Free plan allows (docs/07): per IP and domain.
  rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
