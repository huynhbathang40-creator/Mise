// The ONE copy of the rules that decide whether a phrased insight sentence is acceptable (docs/05 step 4, docs/09 C7).
// Pure, depends only on `./insight.ts` (zod). Imported by `src/insights` (browser check) and `netlify/functions` (server check).
// Owner: insight-writer.
import { hasDigitOutsidePlaceholders, placeholdersIn } from './insight.ts';
import type { InsightKind, PayloadFact } from './insight.ts';

export const MAX_WORDS = 45;

/** Which placeholders each kind must use (exactly once) and may use (at most once). Anything else is unknown. */
export const PLACEHOLDER_RULES: Record<
  InsightKind,
  { required: readonly string[]; optional: readonly string[] }
> = {
  top_category_share: { required: ['top', 'share'], optional: [] },
  concentration_top3: { required: ['share', 'n_groups'], optional: ['top_n'] },
  period_change: {
    required: ['change', 'period'],
    optional: ['value', 'prev_value', 'prev_period', 'direction'],
  },
  best_period: { required: ['period', 'value'], optional: [] },
  worst_period: { required: ['period', 'value'], optional: [] },
  trend_direction: { required: ['from_period', 'to_period'], optional: ['periods', 'direction'] },
  outlier_count: { required: ['outliers'], optional: ['share'] },
  data_quality: { required: ['score'], optional: ['issues'] },
};

// Not listed on purpose (found by testing, knowledge example 01): "không" (not), "một" (a), "năm" (year), "ba" (father).
export const SPELLED =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|half|third|quarter|double|twice|triple|dozen|percent)\b|(?<![\p{L}\p{M}])(hai|bốn|sáu|bảy|tám|chín|mười|trăm|nghìn|ngàn|triệu|tỷ|tỉ|nửa|gấp đôi|gấp ba|phần trăm)(?![\p{L}\p{M}])/iu;

export const MARKUP = /[<>`]|https?:|www\.|\]\(|\*\*/i;
const PLACEHOLDER = /\{\{[a-z][a-z0-9_]{0,23}\}\}/g;

export type SentenceError =
  | 'empty'
  | 'too_long'
  | 'digit'
  | 'spelled_number'
  | 'markup'
  | 'missing_placeholder'
  | 'repeated_placeholder'
  | 'unknown_placeholder';

/**
 * Check one phrased sentence for a fact. `knownNames` are column names the sentence may mention (a column called "Quarter" is
 * not a number); they are taken out before the spelled-number check, never before the digit check. Codes only.
 */
export function sentenceProblems(
  text: string,
  fact: Pick<PayloadFact, 'kind' | 'values'>,
  knownNames: readonly string[] = [],
): SentenceError[] {
  const t = text.normalize('NFC');
  if (t.trim() === '') return ['empty'];
  const problems = new Set<SentenceError>();
  if (t.trim().split(/\s+/).length > MAX_WORDS) problems.add('too_long');
  if (hasDigitOutsidePlaceholders(t)) problems.add('digit');
  let bare = t.replace(PLACEHOLDER, ' ');
  for (const n of [...knownNames].sort((a, b) => b.length - a.length))
    if (n) bare = bare.split(n).join(' ');
  if (SPELLED.test(bare)) problems.add('spelled_number');
  if (MARKUP.test(t)) problems.add('markup');
  const allowed = new Set(Object.keys(fact.values));
  const counts = new Map<string, number>();
  for (const name of placeholdersIn(t)) counts.set(name, (counts.get(name) ?? 0) + 1);
  for (const [name, n] of counts) {
    if (!allowed.has(name)) problems.add('unknown_placeholder');
    if (n > 1) problems.add('repeated_placeholder');
  }
  for (const r of PLACEHOLDER_RULES[fact.kind].required)
    if (!counts.has(r)) problems.add('missing_placeholder');
  return [...problems];
}
