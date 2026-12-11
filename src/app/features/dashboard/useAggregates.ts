// Runs `aggregate` for the key numbers and then for each panel on its own. One call per panel is deliberate: charts stream in
// as they finish, one failing panel shows its own error with Retry while the others stay (docs/ux/03 section 4), and a stale
// answer (the user filtered again meanwhile) is dropped by the generation counter.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DashboardSpec, FilterState } from '../../../contracts/dashboard.ts';
import type { WorkerParams, WorkerResult } from '../../../contracts/worker.ts';
import type { PanelData } from '../../../charts/types.ts';

/** What the dashboard needs from the engine client: just `aggregate` (frontend-engineer's client satisfies this). */
export interface DashboardEngine {
  aggregate(params: WorkerParams<'aggregate'>): Promise<WorkerResult<'aggregate'>>;
}

export type Slot<T> = { status: 'loading' } | { status: 'error' } | { status: 'ok'; data: T };
export type KpiData = WorkerResult<'aggregate'>['kpis'][number];

export interface Aggregates {
  kpis: Slot<KpiData[]>;
  panels: Record<string, Slot<PanelData>>;
  retry(panelId: string | 'kpis'): void;
}

const loading = (spec: DashboardSpec): Pick<Aggregates, 'kpis' | 'panels'> => ({
  kpis: { status: 'loading' },
  panels: Object.fromEntries(
    spec.panels.map((p) => [p.id, { status: 'loading' } as Slot<PanelData>]),
  ),
});

export function useAggregates(
  engine: DashboardEngine,
  spec: DashboardSpec,
  filters: FilterState,
  dataKey: string,
): Aggregates {
  const [state, setState] = useState(() => loading(spec));
  const generation = useRef(0);
  const [nonce, setNonce] = useState(0);
  const retryOnly = useRef<string | null>(null);

  useEffect(() => {
    const gen = ++generation.current;
    const only = retryOnly.current; // set by retry(): redo one panel, leave the others as they are
    retryOnly.current = null;
    const live = () => gen === generation.current;
    const patch = (fn: (s: typeof state) => typeof state) => live() && setState(fn);
    void (async () => {
      if (only === null) patch(() => loading(spec));
      if (only === null || only === 'kpis') {
        if (only === 'kpis') patch((s) => ({ ...s, kpis: { status: 'loading' } }));
        try {
          const r = spec.kpis.length
            ? await engine.aggregate({ spec: { ...spec, panels: [] }, filters })
            : { kpis: [], panels: [] };
          patch((s) => ({ ...s, kpis: { status: 'ok', data: r.kpis } }));
        } catch {
          patch((s) => ({ ...s, kpis: { status: 'error' } }));
        }
      }
      for (const p of spec.panels) {
        if (only !== null && only !== p.id) continue;
        if (only === p.id)
          patch((s) => ({ ...s, panels: { ...s.panels, [p.id]: { status: 'loading' } } }));
        try {
          const r = await engine.aggregate({ spec: { ...spec, kpis: [], panels: [p] }, filters });
          const data = r.panels[0];
          if (!data) throw new Error('no panel in result');
          patch((s) => ({ ...s, panels: { ...s.panels, [p.id]: { status: 'ok', data } } }));
        } catch {
          patch((s) => ({ ...s, panels: { ...s.panels, [p.id]: { status: 'error' } } }));
        }
      }
    })();
    return () => {
      // Invalidate this run; a newer effect (or unmount) makes its late answers harmless.
      if (generation.current === gen) generation.current++;
    };
  }, [engine, spec, filters, dataKey, nonce]);

  const retry = useCallback((id: string) => {
    retryOnly.current = id;
    setNonce((n) => n + 1);
  }, []);
  return { ...state, retry };
}
