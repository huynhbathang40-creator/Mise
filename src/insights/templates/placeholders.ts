// Which placeholders each insight kind must use and may use (docs/05 step 4: "a missing required placeholder" is a reject).
// Required: exactly once. Optional: at most once. Anything that is not a value of the fact is unknown and rejected.
// `netlify/functions/_lib/insights-rules.ts` holds a copy (a Function may import only src/contracts); a test keeps them equal.
import type { InsightKind } from '../../contracts/insight.ts';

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
