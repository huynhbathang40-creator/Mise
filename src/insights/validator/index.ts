// The digit/placeholder validator (docs/05 step 4, D4): the model may phrase, never count. A phrased sentence is accepted only if
//  - it has no digit outside `{{placeholders}}` (any script) and no spelled-out number ("half", "gấp đôi"),
//  - every required placeholder of the kind appears exactly once, optional ones at most once, nothing else,
//  - it is short, plain text (no markup or link).
// A fact whose sentence fails in either language gets the template sentence in both. Pure; runs in the browser after the
// Function has run the same checks (the rules live once, in src/contracts/insight-rules.ts, and the Function imports the same module).
import { sentenceProblems as validateSentence } from '../../contracts/insight-rules.ts';
import type { SentenceError } from '../../contracts/insight-rules.ts';
import type { InsightFact, InsightPayload, InsightReply } from '../../contracts/insight.ts';
import {
  fillPlaceholders,
  localWords,
  renderTemplate,
  restoreAliases,
} from '../templates/index.ts';
import type { Lang } from '../templates/index.ts';

export {
  MAX_WORDS,
  SPELLED,
  sentenceProblems as validateSentence,
} from '../../contracts/insight-rules.ts';
export type { SentenceError } from '../../contracts/insight-rules.ts';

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
