// Health Score arithmetic (ADR 0006, D12). Pure: counts in, breakdown out. No DuckDB, no AI.
//   penalty = weight x severity (importance is 1 for every column), score = clamp(100 - sum, 0, 100),
//   rounded once, half-up, to `rounding.score_decimals`; the band is chosen from the rounded score.
import type { HealthScoreConfig, IssueId } from '../../contracts/health-config.ts';
import { ISSUE_IDS } from '../../contracts/health-config.ts';
import type { HealthScore } from '../../contracts/profile.ts';

export interface IssueCount {
  affected: number;
  denominator: number;
}
export type HealthCounts = Record<IssueId, IssueCount>;

/** Names of the queries kept for "Show your work" (`scoredIssue.sql`). */
export const ISSUE_QUERY_NAME: Record<IssueId, string> = {
  missing_values: 'missing_cells',
  duplicate_rows: 'duplicate_rows',
  wrong_or_mixed_types: 'wrong_types',
  outliers: 'outliers',
  inconsistent_categories: 'categories',
  structure: 'structure',
};

/** `min(1, affected / denominator)`, 0 when the denominator is 0. */
export function severity(c: IssueCount): number {
  if (c.denominator <= 0 || c.affected <= 0) return 0;
  return Math.min(1, c.affected / c.denominator);
}

/** Round half-up to `decimals`. The 1e-9 absorbs floating-point noise on exact ties (86.15 stored as 86.1499999...). */
export function roundHalfUp(x: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.floor(x * f + 0.5 + 1e-9) / f;
}

export function bandFor(rounded: number, config: HealthScoreConfig): HealthScore['band'] {
  const band = config.bands.find((b) => rounded >= b.min);
  return (band ?? config.bands[config.bands.length - 1]!).id;
}

export function computeHealth(
  counts: HealthCounts,
  meta: { rows: number; columns: number; provisional: boolean },
  config: HealthScoreConfig,
): HealthScore {
  const issues = ISSUE_IDS.map((id) => {
    const c = counts[id];
    const sev = severity(c);
    const weight = config.weights[id];
    return {
      id,
      affected: c.affected,
      denominator: c.denominator,
      severity: sev,
      weight,
      importance: 1 as const,
      penalty: weight * sev,
      sql: ISSUE_QUERY_NAME[id],
    };
  });
  const penalty_total = issues.reduce((a, i) => a + i.penalty, 0);
  const raw = Math.min(100, Math.max(0, 100 - penalty_total));
  const score = roundHalfUp(raw, config.rounding.score_decimals);
  return {
    config_version: config.version,
    rows: meta.rows,
    columns: meta.columns,
    issues,
    penalty_total,
    score,
    band: bandFor(score, config),
    provisional: meta.provisional,
  };
}

/** Name tokens: split on non-letters and camelCase, lower-cased (`OrderID` -> order, id; `Paid` -> paid). */
export function nameTokens(name: string): string[] {
  return name
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{M}]+/u)
    .map((t) => t.toLowerCase())
    .filter(Boolean);
}

export function isIdLike(name: string, config: HealthScoreConfig): boolean {
  const ids = new Set(config.thresholds.id_like_tokens.map((t) => t.toLowerCase()));
  return nameTokens(name).some((t) => ids.has(t));
}

/** Header problems that are visible from the name alone (docs/02 "Structure"): generated names. */
const GENERATED = /^(column|col|field|unnamed|_c)[\s_:]*\d+$|^unnamed:\s*\d+$|^column\d+$/i;
export function isGeneratedHeader(name: string): boolean {
  return GENERATED.test(name.trim());
}
