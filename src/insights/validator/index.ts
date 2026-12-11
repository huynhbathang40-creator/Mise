// The digit/placeholder validator (docs/05 step 4, D4): the model may phrase, never count. A phrased sentence is accepted only if
//  - it has no digit outside `{{placeholders}}` (any script) and no spelled-out number ("half", "gấp đôi"),
//  - every required placeholder of the kind appears exactly once, optional ones at most once, nothing else,
//  - it is short, plain text (no markup or link).
// A fact whose sentence fails in either language gets the template sentence in both. Pure; runs in the browser after the
// Function has run the same checks (the Function holds a copy of the rules, see netlify/functions/_lib/insights-rules.ts).
import { hasDigitOutsidePlaceholders } from '../../contracts/insight.ts';
import type {
  InsightFact,
  InsightPayload,
  InsightReply,
  PayloadFact,
} from '../../contracts/insight.ts';
import {
  PLACEHOLDER_RULES,
  fillPlaceholders,
  localWords,
  renderTemplate,
  restoreAliases,
} from '../templates/index.ts';
import type { Lang } from '../templates/index.ts';

export const MAX_WORDS = 45;

// Not listed on purpose (found by testing, knowledge example 01): "không" (not), "một" (a), "năm" (year), "ba" (father).
export const SPELLED =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|half|third|quarter|double|twice|triple|dozen|percent)\b|(?<![\p{L}\p{M}])(hai|bốn|sáu|bảy|tám|chín|mười|trăm|nghìn|ngàn|triệu|tỷ|tỉ|nửa|gấp đôi|gấp ba|phần trăm)(?![\p{L}\p{M}])/iu;

export type SentenceError =
  | 'empty'
  | 'too_long'
  | 'digit'
  | 'spelled_number'
  | 'markup'
  | 'missing_placeholder'
  | 'repeated_placeholder'
  | 'unknown_placeholder';

const PLACEHOLDER = /\{\{([a-z][a-z0-9_]{0,23})\}\}/g;
const MARKUP = /[<>`]|https?:|www\.|\]\(|\*\*/i;

/**
 * Check one phrased sentence for a fact. `knownNames` are column names the sentence may mention (a column called "Quarter" is
 * not a number); they are taken out before the spelled-number check, never before the digit check.
 */
export function validateSentence(
  text: string,
  fact: Pick<PayloadFact, 'kind' | 'values'>,
  knownNames: readonly string[] = [],
): SentenceError[] {
  const errors = new Set<SentenceError>();
  const t = text.normalize('NFC');
  if (t.trim() === '') return ['empty'];
  if (t.trim().split(/\s+/).length > MAX_WORDS) errors.add('too_long');
  if (hasDigitOutsidePlaceholders(t)) errors.add('digit');
  let bare = t.replace(PLACEHOLDER, ' ');
  for (const n of [...knownNames].sort((a, b) => b.length - a.length))
    if (n) bare = bare.split(n).join(' ');
  if (SPELLED.test(bare)) errors.add('spelled_number');
  if (MARKUP.test(t)) errors.add('markup');

  const rules = PLACEHOLDER_RULES[fact.kind];
  const allowed = new Set(Object.keys(fact.values));
  const counts = new Map<string, number>();
  for (const m of t.matchAll(PLACEHOLDER))
    counts.set(m[1] as string, (counts.get(m[1] as string) ?? 0) + 1);
  for (const [name, n] of counts) {
    if (!allowed.has(name)) errors.add('unknown_placeholder');
    if (n > 1) errors.add('repeated_placeholder');
  }
  for (const r of rules.required) if ((counts.get(r) ?? 0) === 0) errors.add('missing_placeholder');
  return [...errors];
}

export type InsightSource = 'ai' | 'template';

export interface RenderedInsight {
  id: string;
  kind: InsightFact['kind'];
  text: Record<Lang, string>;
  source: InsightSource;
  sql: string;
  /** Why the AI sentence was not used, when `source` is `template` and an AI reply existed for this fact. Codes only. */
  rejected?: SentenceError[];
}

export interface ResolveContext {
  /** What was sent (null when AI was off or nothing was sent). */
  payload: InsightPayload | null;
  /** `Column B` to the real name, for aliased payloads. */
  aliasMap: Readonly<Record<string, string>>;
}

/**
 * Turn facts and an optional AI reply into the sentences to show. A fact uses the AI sentences only when both languages pass
 * the validator; otherwise the template. The fact's own values fill the placeholders, so every number comes from code.
 */
export function resolveInsights(
  facts: readonly InsightFact[],
  reply: InsightReply | null,
  ctx: ResolveContext,
): RenderedInsight[] {
  const phrased =
    reply && 'insights' in reply
      ? new Map(reply.insights.map((i) => [i.id, i]))
      : new Map<string, { en: string; vi: string }>();
  const sent = new Map((ctx.payload?.facts ?? []).map((f) => [f.id, f]));
  const names = ctx.payload?.columns.map((c) => c.name) ?? [];
  return facts.map((fact): RenderedInsight => {
    const base = { id: fact.id, kind: fact.kind, sql: fact.sql };
    const ai = phrased.get(fact.id);
    const sentFact = sent.get(fact.id);
    if (ai && sentFact) {
      const errs = (['en', 'vi'] as const).flatMap((l) => validateSentence(ai[l], sentFact, names));
      if (errs.length === 0) {
        const text = (l: Lang) => restoreAliases(fillPlaceholders(ai[l], fact, l), ctx.aliasMap);
        return { ...base, text: { en: text('en'), vi: text('vi') }, source: 'ai' };
      }
      return { ...base, text: templates(fact), source: 'template', rejected: [...new Set(errs)] };
    }
    return { ...base, text: templates(fact), source: 'template' };
  });
}

const templates = (fact: InsightFact): Record<Lang, string> => ({
  en: renderTemplate(fact, 'en'),
  vi: renderTemplate(fact, 'vi'),
});

export { localWords };
