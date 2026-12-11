// Server-side checks on the model's phrasing (docs/05 step 4, docs/09 C7). Owner: insight-writer.
// A Function may import only `src/contracts`, so the rules that `src/insights/validator` applies in the browser are repeated
// here; `tests/unit/insights/rules-parity.test.ts` keeps the two copies equal. The browser checks again after this.
import { hasDigitOutsidePlaceholders, placeholdersIn } from '../../../src/contracts/insight.ts';
import type { InsightKind, InsightPayload, PayloadFact } from '../../../src/contracts/insight.ts';

export const MAX_WORDS = 45;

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

export const SPELLED =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|hundred|thousand|million|billion|half|third|quarter|double|twice|triple|dozen|percent)\b|(?<![\p{L}\p{M}])(hai|bốn|sáu|bảy|tám|chín|mười|trăm|nghìn|ngàn|triệu|tỷ|tỉ|nửa|gấp đôi|gấp ba|phần trăm)(?![\p{L}\p{M}])/iu;

const MARKUP = /[<>`]|https?:|www\.|\]\(|\*\*/i;
const PLACEHOLDER = /\{\{[a-z][a-z0-9_]{0,23}\}\}/g;

/** Is this sentence acceptable for this fact? Codes only; nothing from the text is returned. */
export function sentenceProblems(
  text: string,
  fact: PayloadFact,
  knownNames: readonly string[],
): string[] {
  const t = text.normalize('NFC');
  if (t.trim() === '') return ['empty'];
  const problems = new Set<string>();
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

export interface RawInsight {
  id: string;
  en: string;
  vi: string;
}

/** Keep the model's insights that are valid in both languages, once per fact id; count the rest. */
export function keepValid(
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
