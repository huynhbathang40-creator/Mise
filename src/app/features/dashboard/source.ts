// How the dashboard gets its data. The app store does not exist yet, so the route reads a minimal source from this context
// and shows the "Clean a file first" state when there is none. frontend-engineer wires it (see the Handoff of Phase B):
// provide `<DashboardSourceContext value={{ engine, columns, spec, dataKey, onSpec }}>` from the store, or render
// `<DashboardView {...source} />` directly in `routes/dashboard.tsx`.
import { createContext, useContext } from 'react';
import type { PickColumn } from '../../../charts/autopick.ts';
import type { DashboardSpec } from '../../../contracts/dashboard.ts';
import type { DashboardEngine } from './useAggregates.ts';

export interface DashboardSource {
  engine: DashboardEngine;
  /** The profile's columns of the current step (`Profile['columns']`); used only to build a spec when none is stored. */
  columns: readonly PickColumn[];
  /** The spec stored in the recipe `dashboard` key, if any (a replayed recipe gives next month's file the same dashboard). */
  spec: DashboardSpec | null;
  /** Changes whenever the data changes (recipe step, new file), so the charts re-query. */
  dataKey: string;
  /** Called with the spec the dashboard is showing, so the store can save it in the recipe. */
  onSpec?(spec: DashboardSpec): void;
}

export const DashboardSourceContext = createContext<DashboardSource | null>(null);
export const useDashboardSource = (): DashboardSource | null => useContext(DashboardSourceContext);
