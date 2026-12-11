// DashboardView with a fake engine: KPIs and panels render, "View as table" shows the same rows, a table tap is a cross-filter
// that re-queries every panel with one shared filter, one failing panel shows its own error and recovers on Retry.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PickColumn } from '../../../src/charts/autopick.ts';
import type { WorkerParams, WorkerResult } from '../../../src/contracts/worker.ts';
import { DashboardView } from '../../../src/app/features/dashboard/DashboardView.tsx';
import DashboardRoute from '../../../src/app/routes/dashboard.tsx';
import { memoryPersistence } from '../../../src/app/store/idb.ts';
import { createSessionStore } from '../../../src/app/store/session.ts';
import { StoreProvider } from '../../../src/app/store/store.tsx';
import type { EngineClient } from '../../../src/app/engine-client.ts';

// ECharts needs real layout; the chart itself is covered by the option tests and the browser E2E.
vi.mock('../../../src/charts/mount.ts', () => ({
  createChart: () => ({ setOption: vi.fn(), resize: vi.fn(), onPick: vi.fn(), dispose: vi.fn() }),
}));
class RO {
  observe() {}
  disconnect() {}
  unobserve() {}
}
globalThis.ResizeObserver = RO as unknown as typeof ResizeObserver;

const col = (
  name: string,
  semantic_type: PickColumn['semantic_type'],
  over: Partial<PickColumn> = {},
): PickColumn => ({
  name,
  semantic_type,
  distinct_approx: 4,
  count: 100,
  missing: 0,
  mean: null,
  min: null,
  max: null,
  ...over,
});
const columns = [
  col('Order Date', 'date', { distinct_approx: 90, min: '2026-01-01', max: '2026-03-31' }),
  col('Region', 'category'),
  col('Amount', 'measure', { mean: 10, distinct_approx: 90, min: '0', max: '99' }),
];

type Params = WorkerParams<'aggregate'>;
function fakeEngine(failFirstTrend = false) {
  const calls: Params[] = [];
  let failed = false;
  return {
    calls,
    engine: {
      async aggregate(p: Params): Promise<WorkerResult<'aggregate'>> {
        calls.push(p);
        const north = p.filters?.categories[0]?.values.includes('North') ?? false;
        const panel = p.spec.panels[0];
        if (panel?.kind === 'trend' && failFirstTrend && !failed) {
          failed = true;
          throw new Error('boom');
        }
        return {
          kpis: p.spec.kpis.map((k) => ({
            id: k.id,
            value: north ? 5 : 10,
            previous: north ? 4 : null,
            sql: 'SELECT 1',
          })),
          panels: p.spec.panels.map((pn) => ({
            id: pn.id,
            columns:
              pn.kind === 'trend'
                ? [
                    { name: 'd', type: 'date' as const },
                    { name: 'v', type: 'number' as const },
                  ]
                : [
                    { name: 'c', type: 'text' as const },
                    { name: 'v', type: 'number' as const },
                  ],
            rows:
              pn.kind === 'trend'
                ? [
                    ['2026-01-01', 3],
                    ['2026-02-01', 7],
                  ]
                : north
                  ? [['North', 70]]
                  : [
                      ['North', 70],
                      ['South', 30],
                    ],
            sql: `SELECT ${pn.id}`,
          })),
        };
      },
    },
  };
}

afterEach(cleanup);

describe('DashboardView', () => {
  it('shows key numbers and one panel per spec entry, each with a table toggle and its SQL', async () => {
    const { engine } = fakeEngine();
    const onSpec = vi.fn();
    render(<DashboardView engine={engine} columns={columns} dataKey="a" onSpec={onSpec} />);
    await screen.findByRole('heading', { name: 'Total Amount per week' });
    expect(await screen.findByText('Dashboard ready, 3 charts')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Total Amount by Region' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'View as table' })).toHaveLength(3);
    expect(screen.getAllByText('Show your work')).toHaveLength(3);
    expect(onSpec).toHaveBeenCalledOnce();
    expect(onSpec.mock.calls[0]?.[0].mise_dashboard).toBe(1);
  });

  it('View as table lists the same rows; tapping a row filters every panel and shows a removable chip', async () => {
    const { engine, calls } = fakeEngine();
    render(<DashboardView engine={engine} columns={columns} dataKey="a" />);
    const panel = (await screen.findByRole('heading', { name: 'Total Amount by Region' })).closest(
      'section',
    ) as HTMLElement;
    await within(panel).findByRole('button', { name: 'View as table' });
    fireEvent.click(within(panel).getByRole('button', { name: 'View as table' }));
    const table = within(panel).getByRole('table');
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent),
    ).toEqual(['RegionTotal Amount', 'North70', 'South30']);

    const before = calls.length;
    fireEvent.click(within(table).getByRole('button', { name: 'Filter to North' }));
    const chip = await screen.findByRole('button', { name: 'Remove filter Region: North' });
    await waitFor(() => expect(calls.length).toBeGreaterThan(before));
    // Every call after the tap carries the same filter: one shared WHERE for KPIs and all panels.
    const after = calls.slice(before);
    expect(after.length).toBe(1 + 3);
    expect(
      after.every(
        (c) =>
          JSON.stringify(c.filters?.categories) ===
          JSON.stringify([{ column: 'Region', values: ['North'] }]),
      ),
    ).toBe(true);
    await waitFor(() => expect(screen.getAllByText('5').length).toBeGreaterThan(0)); // the KPIs re-queried (value 5, previous 4)
    expect(screen.getAllByText(/Up 25% vs the previous period/).length).toBeGreaterThan(0);

    fireEvent.click(chip);
    await waitFor(() => expect(screen.queryByRole('button', { name: /Remove filter/ })).toBeNull());
    expect(calls[calls.length - 1]?.filters?.categories).toEqual([]);
  });

  it('a failing panel shows its own error with Retry; the others stay', async () => {
    const { engine } = fakeEngine(true);
    render(<DashboardView engine={engine} columns={columns} dataKey="a" />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This chart could not be drawn');
    expect(screen.getByRole('heading', { name: 'Total Amount by Region' })).toBeTruthy();
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(screen.getAllByRole('button', { name: 'View as table' })).toHaveLength(3);
  });

  it('uses a stored spec as it is (a replayed recipe) and does not report it again', async () => {
    const { engine } = fakeEngine();
    const stored = {
      mise_dashboard: 1 as const,
      kpis: [],
      panels: [
        {
          id: 'by-1',
          kind: 'breakdown' as const,
          chart: 'bar' as const,
          measure: { agg: 'count' as const, column: null },
          category: 'Region',
        },
      ],
      filters: { date: null, categories: [] },
    };
    const onSpec = vi.fn();
    render(
      <DashboardView engine={engine} columns={[]} spec={stored} dataKey="a" onSpec={onSpec} />,
    );
    await screen.findByRole('heading', { name: 'Rows by Region' });
    expect(screen.getByText('No numbers to chart. Showing counts per category.')).toBeTruthy();
    expect(onSpec).not.toHaveBeenCalled();
  });
});

describe('DashboardRoute', () => {
  it('without cleaned data shows "Clean a file first" and a way back', () => {
    const store = createSessionStore({
      engine: {} as EngineClient,
      persistence: memoryPersistence(),
      restart() {},
    });
    render(
      <StoreProvider store={store}>
        <DashboardRoute />
      </StoreProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Clean a file first' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Check a file' }).getAttribute('href')).toBe('/');
  });
});
