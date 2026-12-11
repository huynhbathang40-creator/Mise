// Turns a Profile into the issue cards of the Health Score screen. Penalties, counts and bands come from the profile
// (ADR 0006): nothing is recomputed here.
import type { IssueId } from '../../../contracts/health-config.ts';
import type { Profile } from '../../../contracts/profile.ts';

export interface IssueGroup {
  id: IssueId;
  penalty: number;
  affected: number;
  denominator: number;
  columns: string[];
  /** One of the user's own values, shown locally. */
  example: { value: string; column: string } | null;
  sql: string;
  /** Opt-in fix this card can switch on, and the columns it covers. */
  optIn: { kind: 'fill_median' | 'cap_outliers'; columns: string[] } | null;
  status: 'fix' | 'flag' | 'review';
}

const STATUS: Record<IssueId, IssueGroup['status']> = {
  missing_values: 'fix',
  duplicate_rows: 'fix',
  wrong_or_mixed_types: 'fix',
  inconsistent_categories: 'fix',
  outliers: 'flag',
  structure: 'review',
};
const MAX_SQL_QUERIES = 3;

export function groupIssues(profile: Profile): IssueGroup[] {
  const groups: IssueGroup[] = [];
  for (const h of profile.health.issues) {
    if (h.affected === 0 && h.penalty === 0) continue;
    const related = profile.issues.filter((i) => i.id === h.id && i.affected_count > 0);
    const columns = [
      ...new Set(related.map((i) => i.column).filter((c): c is string => c !== null)),
    ];
    const withExample = related.find((i) => i.example_values.length > 0 && i.column !== null);
    const queries = [...new Set(related.map((i) => i.sql).filter((s) => s.trim() !== ''))].slice(
      0,
      MAX_SQL_QUERIES,
    );
    let optIn: IssueGroup['optIn'] = null;
    if (h.id === 'outliers' && columns.length > 0) optIn = { kind: 'cap_outliers', columns };
    if (h.id === 'missing_values') {
      const numeric = columns.filter(
        (c) => profile.columns.find((p) => p.name === c)?.dominant_type === 'number',
      );
      if (numeric.length > 0) optIn = { kind: 'fill_median', columns: numeric };
    }
    groups.push({
      id: h.id,
      penalty: h.penalty,
      affected: h.affected,
      denominator: h.denominator,
      columns,
      example:
        withExample && withExample.column
          ? { value: withExample.example_values[0] as string, column: withExample.column }
          : null,
      sql: queries.join('\n\n'),
      optIn,
      status: STATUS[h.id],
    });
  }
  return groups.sort((a, b) => b.penalty - a.penalty);
}

export const BAND_KEY = {
  ready_to_cook: 'score.band.ready',
  needs_a_little_prep: 'score.band.little',
  needs_prep: 'score.band.needs',
} as const;
export const BAND_COLOR = {
  ready_to_cook: 'green',
  needs_a_little_prep: 'amber',
  needs_prep: 'red',
} as const;

/** One decimal, in the person's language (Intl). */
export const scoreText = (score: number, locale: 'en' | 'vi'): string =>
  new Intl.NumberFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(score);
