// Template sentences (EN/VI) for every insight kind: the fallback when AI is off, busy, refuses or fails validation (D4, D20).
// Local-only: they may name your real columns, because the sentence never leaves the device. No digits, one placeholder per
// number (`{{share}}`), formatted here with Intl.
import type { Grain } from '../../contracts/dashboard.ts';
import type { InsightFact, InsightKind } from '../../contracts/insight.ts';
import { formatValue, grainWord } from './format.ts';
import { INSIGHT_DICT, msg } from './messages.ts';
import type { InsightKey, Lang } from './messages.ts';

export { PLACEHOLDER_RULES } from './placeholders.ts';
export { formatNumber, formatPeriod, formatValue } from './format.ts';
export { msg, INSIGHT_DICT } from './messages.ts';
export type { InsightKey, Lang } from './messages.ts';

const SERIES: readonly InsightKind[] = [
  'period_change',
  'best_period',
  'worst_period',
  'trend_direction',
];
const SHARES: readonly InsightKind[] = ['top_category_share', 'concentration_top3'];

/** Which template key a fact uses (direction and singular/plural pick a variant). */
export function templateKey(fact: Pick<InsightFact, 'kind' | 'values'>): InsightKey {
  const dir = fact.values.direction;
  const direction = dir && dir.t === 'direction' ? dir.value : 'flat';
  switch (fact.kind) {
    case 'period_change':
    case 'trend_direction':
      return `insight.tpl.${fact.kind}.${direction}` as InsightKey;
    case 'outlier_count': {
      const n = fact.values.outliers;
      return `insight.tpl.outlier_count.${n && n.t === 'number' && n.value === 1 ? 'one' : 'other'}` as InsightKey;
    }
    case 'data_quality': {
      const n = fact.values.issues;
      return `insight.tpl.data_quality.${n && n.t === 'number' && n.value === 1 ? 'one' : 'other'}` as InsightKey;
    }
    default:
      return `insight.tpl.${fact.kind}` as InsightKey;
  }
}

/** The unfilled template: `{{name}}` placeholders for the fact's values and for the local words below. */
export function templateText(fact: Pick<InsightFact, 'kind' | 'values'>, lang: Lang): string {
  return INSIGHT_DICT[lang][templateKey(fact)];
}

/**
 * Local words a template may use besides the fact's own values: `subject` ("Total Amount"), `subject_mid` (same, for the
 * middle of a sentence), `category`, `column`, `grain`. Built from the fact's column names and, for a count, the rows wording.
 */
export function localWords(
  fact: Pick<InsightFact, 'kind' | 'columns' | 'grain'>,
  lang: Lang,
): Record<string, string> {
  const cols = fact.columns;
  const measure = SERIES.includes(fact.kind)
    ? cols.length === 2
      ? cols[0]
      : undefined
    : SHARES.includes(fact.kind)
      ? cols[1]
      : undefined;
  const isCountMeasure =
    (SERIES.includes(fact.kind) || SHARES.includes(fact.kind)) && measure === undefined;
  const words: Record<string, string> = {
    subject: isCountMeasure
      ? msg(lang, 'insight.subject.count')
      : msg(lang, 'insight.subject.sum', { measure: measure ?? '' }),
    subject_mid: isCountMeasure
      ? msg(lang, 'insight.subject.count.mid')
      : msg(lang, 'insight.subject.sum.mid', { measure: measure ?? '' }),
    category: SHARES.includes(fact.kind) ? (cols[0] ?? '') : '',
    column: fact.kind === 'outlier_count' ? (cols[0] ?? '') : '',
    grain: grainWord(fact.grain as Grain | null, lang),
  };
  return words;
}

const upperFirst = (s: string) => (s.length > 0 ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s);

/** Fill `{{name}}` from the fact's values (formatted with Intl) and, when `locals` is given, from the local words. Unknown names stay. */
export function fillPlaceholders(
  sentence: string,
  fact: Pick<InsightFact, 'values'>,
  lang: Lang,
  locals?: Record<string, string>,
): string {
  const filled = sentence.replace(/\{\{([a-z][a-z0-9_]{0,23})\}\}/g, (m, name: string) => {
    const v = fact.values[name];
    if (v) return formatValue(v, lang);
    if (locals && name in locals) return locals[name] as string;
    return m;
  });
  return upperFirst(filled.normalize('NFC'));
}

/** The template sentence of a fact in one language, fully filled. */
export function renderTemplate(fact: InsightFact, lang: Lang): string {
  return fillPlaceholders(templateText(fact, lang), fact, lang, localWords(fact, lang));
}

/** Put real column names back into a sentence that was phrased from aliased names (`Column B` to `Amount`). Longest alias first. */
export function restoreAliases(
  sentence: string,
  aliasMap: Readonly<Record<string, string>>,
): string {
  return Object.keys(aliasMap)
    .sort((a, b) => b.length - a.length)
    .reduce(
      (s, alias) =>
        s.replace(new RegExp(`${alias}(?![A-Za-z])`, 'g'), () => aliasMap[alias] as string),
      sentence,
    );
}
