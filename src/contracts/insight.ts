// Insight contracts (docs/05, ADR 0001, interview 04 R8, docs/09 §3 canary C2-C7).
// Content owner: insight-writer. Changes need an architect review AND security-privacy-expert sign-off.
// Deny-listed from the Agent Console (ADR 0005). Imports nothing but zod, on purpose: this file is the whole
// privacy review of what leaves the browser, and both the browser and `netlify/functions/insights.mts` import it.
//
// Two shapes:
//  - `InsightFact`: local only (engine -> app). Holds the SQL for "Show your work" and raw labels.
//  - `InsightPayload`: the ONLY user-derived data that is ever sent (POST /api/insights). Strict, capped at 16 KB.
//    Column names appear only in `columns`; facts refer to columns by index. No field can hold rows, sample values,
//    example values, SQL, file or sheet names. Category labels carry their group size, which must be >= 5.
import { z } from 'zod';

export const INSIGHT_PAYLOAD_VERSION = 1 as const;
/** Byte cap on the UTF-8 JSON body. 16 KB + 1 byte is refused with 413 (docs/09 C7). */
export const INSIGHT_PAYLOAD_MAX_BYTES = 16_384;
/** Small-cell suppression: groups with fewer rows are dropped before the payload is built. */
export const MIN_GROUP_ROWS = 5;
export const MAX_FACTS = 8;

/** Same list as `SEMANTIC_TYPES` in profile.ts (duplicated so this file depends on zod only; a test keeps them equal). */
export const INSIGHT_SEMANTIC_TYPES = [
  'date',
  'measure',
  'year',
  'id',
  'category',
  'high_card_text',
  'boolean',
  'geo',
] as const;

export const INSIGHT_KINDS = [
  'top_category_share',
  'period_change',
  'best_period',
  'worst_period',
  'trend_direction',
  'concentration_top3',
  'outlier_count',
  'data_quality',
] as const;
export const insightKindSchema = z.enum(INSIGHT_KINDS);
export type InsightKind = z.infer<typeof insightKindSchema>;

// eslint-disable-next-line no-control-regex -- rejecting control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const safeText = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((s) => !CONTROL.test(s), 'control characters are not allowed');

/** Placeholder names, used as `{{name}}` in phrased sentences. */
export const placeholderKeySchema = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/);
const factId = z.string().regex(/^i[0-9]{1,2}$/);
const grain = z.enum(['day', 'week', 'month', 'quarter', 'year']);
/** ISO period labels only: 2026, 2026-Q4, 2026-11, 2026-W45, 2026-11-05. */
const period = z.string().regex(/^\d{4}(-Q[1-4]|-W\d{2}|-\d{2}(-\d{2})?)?$/);

// ---------------------------------------------------------------------------------------------------------
// Fact values

const numberValue = z
  .object({
    t: z.literal('number'),
    value: z.number().finite(),
    fmt: z.enum(['number', 'integer', 'percent', 'currency']),
  })
  .strict();
const periodValue = z.object({ t: z.literal('period'), value: period }).strict();
const directionValue = z
  .object({ t: z.literal('direction'), value: z.enum(['up', 'down', 'flat']) })
  .strict();
/** A category label in the payload: already masked (`Item n`) if its column looks personal; group size >= 5. */
const payloadLabelValue = z
  .object({
    t: z.literal('label'),
    value: safeText(80),
    rows: z.number().int().min(MIN_GROUP_ROWS),
  })
  .strict();
export const payloadFactValueSchema = z.discriminatedUnion('t', [
  numberValue,
  periodValue,
  directionValue,
  payloadLabelValue,
]);
export type PayloadFactValue = z.infer<typeof payloadFactValueSchema>;

/** Local label: the raw value and its source column; the payload builder masks or drops it. */
const localLabelValue = z
  .object({
    t: z.literal('label'),
    value: z.string().max(512),
    column: z.string().max(256),
    rows: z.number().int().nonnegative(),
  })
  .strict();
export const localFactValueSchema = z.discriminatedUnion('t', [
  numberValue,
  periodValue,
  directionValue,
  localLabelValue,
]);

const valuesRecord = <T extends z.ZodType>(v: T) =>
  z.record(placeholderKeySchema, v).refine((r) => {
    const n = Object.keys(r).length;
    return n >= 1 && n <= 12;
  }, 'a fact has 1 to 12 values');

// ---------------------------------------------------------------------------------------------------------
// Local fact (engine `insightFacts` -> app). Never sent.

export const insightFactSchema = z
  .object({
    id: factId,
    kind: insightKindSchema,
    /** Column names the fact is about (local). */
    columns: z.array(z.string().max(256)).min(1).max(3),
    grain: grain.nullable(),
    values: valuesRecord(localFactValueSchema),
    /** The SQL that produced every number, for "Show your work". Stays on the device. */
    sql: z.string().min(1),
    /** Ranking score (effect size), computed by code. */
    effect: z.number().finite(),
  })
  .strict();
export type InsightFact = z.infer<typeof insightFactSchema>;

// ---------------------------------------------------------------------------------------------------------
// The payload: the only thing that leaves the browser for insights

export const payloadFactSchema = z
  .object({
    id: factId,
    kind: insightKindSchema,
    /** Indexes into `InsightPayload.columns`. */
    columns: z.array(z.number().int().nonnegative()).min(1).max(3),
    grain: grain.nullable(),
    values: valuesRecord(payloadFactValueSchema),
  })
  .strict();
export type PayloadFact = z.infer<typeof payloadFactSchema>;

export const insightPayloadSchema = z
  .object({
    v: z.literal(INSIGHT_PAYLOAD_VERSION),
    /** True when the user chose "alias column names": names are then `Column A`, `Column B`, ... */
    aliased: z.boolean(),
    columns: z
      .array(
        z.object({ name: safeText(128), semantic_type: z.enum(INSIGHT_SEMANTIC_TYPES) }).strict(),
      )
      .min(1)
      .max(100),
    facts: z.array(payloadFactSchema).min(1).max(MAX_FACTS),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (new Set(p.columns.map((c) => c.name)).size !== p.columns.length)
      ctx.addIssue({ code: 'custom', path: ['columns'], message: 'duplicate column name' });
    if (p.aliased && p.columns.some((c) => !/^Column [A-Z]{1,2}$/.test(c.name)))
      ctx.addIssue({
        code: 'custom',
        path: ['columns'],
        message: 'aliased payload must use "Column A" style names',
      });
    if (new Set(p.facts.map((f) => f.id)).size !== p.facts.length)
      ctx.addIssue({ code: 'custom', path: ['facts'], message: 'duplicate fact id' });
    p.facts.forEach((f, i) => {
      if (f.columns.some((c) => c >= p.columns.length))
        ctx.addIssue({
          code: 'custom',
          path: ['facts', i, 'columns'],
          message: 'column index out of range',
        });
    });
  });
export type InsightPayload = z.infer<typeof insightPayloadSchema>;

/** UTF-8 byte length without TextEncoder (keeps this file free of host globals). */
export function utf8ByteLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (
      c >= 0xd800 &&
      c <= 0xdbff &&
      i + 1 < s.length &&
      (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00
    ) {
      n += 4;
      i++;
    } else n += 3;
  }
  return n;
}

export type PayloadResult =
  | { ok: true; payload: InsightPayload; body: string; bytes: number }
  | { ok: false; status: 400 | 413; reason: string };

/**
 * Browser side: validate and serialise. `body` is exactly what is POSTed and what "What we send" shows.
 * The reason text never contains payload content.
 */
export function encodeInsightPayload(input: unknown): PayloadResult {
  const r = insightPayloadSchema.safeParse(input);
  if (!r.success)
    return {
      ok: false,
      status: 400,
      reason: `invalid payload at ${r.error.issues[0]?.path.join('.') ?? ''}`,
    };
  const body = JSON.stringify(r.data);
  const bytes = utf8ByteLength(body);
  if (bytes > INSIGHT_PAYLOAD_MAX_BYTES)
    return {
      ok: false,
      status: 413,
      reason: `payload is ${bytes} bytes; the cap is ${INSIGHT_PAYLOAD_MAX_BYTES}`,
    };
  return { ok: true, payload: r.data, body, bytes };
}

/**
 * Function side: check the size BEFORE JSON.parse, then the same strict schema.
 * The reason text never contains payload content (Function logs hold counts only).
 */
export function decodeInsightPayload(body: string): PayloadResult {
  const bytes = utf8ByteLength(body);
  if (bytes > INSIGHT_PAYLOAD_MAX_BYTES)
    return {
      ok: false,
      status: 413,
      reason: `payload is ${bytes} bytes; the cap is ${INSIGHT_PAYLOAD_MAX_BYTES}`,
    };
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return { ok: false, status: 400, reason: 'body is not JSON' };
  }
  const r = insightPayloadSchema.safeParse(raw);
  if (!r.success)
    return {
      ok: false,
      status: 400,
      reason: `invalid payload at ${r.error.issues[0]?.path.join('.') ?? ''}`,
    };
  return { ok: true, payload: r.data, body, bytes };
}

// ---------------------------------------------------------------------------------------------------------
// The reply (Function -> browser): placeholder sentences, never digits (docs/05 step 4, D4, D20)

/** True when the text has a digit (any script, `\p{Nd}`) outside `{{placeholder}}`, or inside a malformed placeholder. */
export function hasDigitOutsidePlaceholders(text: string): boolean {
  return /\p{Nd}/u.test(text.replace(/\{\{[a-z][a-z0-9_]{0,23}\}\}/g, ''));
}
/** Placeholder names used in a sentence. */
export function placeholdersIn(text: string): string[] {
  return [...text.matchAll(/\{\{([a-z][a-z0-9_]{0,23})\}\}/g)].map((m) => m[1] as string);
}

const sentence = safeText(400).refine(
  (s) => !hasDigitOutsidePlaceholders(s),
  'digit outside a placeholder',
);

export const phrasedInsightSchema = z.object({ id: factId, en: sentence, vi: sentence }).strict();
export const insightReplySchema = z.union([
  z.object({ insights: z.array(phrasedInsightSchema).min(1).max(MAX_FACTS) }).strict(),
  /** Templates only: budget used up, refusal (D20), error after the Sonnet fallback, or AI off. */
  z.object({ fallback: z.literal(true) }).strict(),
]);
export type InsightReply = z.infer<typeof insightReplySchema>;

/**
 * Reply schema bound to one payload: ids must be facts of the payload, and each sentence may use only that fact's
 * placeholders. Required-placeholder rules per kind belong to src/insights/validator (templates).
 */
export function insightReplyFor(payload: InsightPayload) {
  const keys = new Map(payload.facts.map((f) => [f.id, new Set(Object.keys(f.values))]));
  return insightReplySchema.superRefine((r, ctx) => {
    if (!('insights' in r)) return;
    r.insights.forEach((ins, i) => {
      const allowed = keys.get(ins.id);
      if (!allowed) {
        ctx.addIssue({ code: 'custom', path: ['insights', i, 'id'], message: 'unknown fact id' });
        return;
      }
      for (const lang of ['en', 'vi'] as const)
        if (placeholdersIn(ins[lang]).some((k) => !allowed.has(k)))
          ctx.addIssue({
            code: 'custom',
            path: ['insights', i, lang],
            message: 'unknown placeholder',
          });
    });
  });
}
