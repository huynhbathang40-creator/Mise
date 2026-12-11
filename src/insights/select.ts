// Which facts the Insights list shows (docs/05 step 2: keep the top 5 to 8). Facts arrive ranked from the engine.
// A fact about a group of fewer than MIN_GROUP_ROWS rows is not shown at all: it says little and could point at one person.
import { MAX_FACTS, MIN_GROUP_ROWS } from '../contracts/insight.ts';
import type { InsightFact } from '../contracts/insight.ts';

export function selectFacts(facts: readonly InsightFact[]): InsightFact[] {
  return facts
    .filter((f) =>
      Object.values(f.values).every((v) => v.t !== 'label' || v.rows >= MIN_GROUP_ROWS),
    )
    .slice(0, MAX_FACTS);
}
