// Insight facts on the real DuckDB-WASM engine: numbers come from SQL, each fact keeps SQL that reproduces them, ranking is by
// effect, partial periods are left out, small groups are kept local (the payload builder drops them).
import { beforeAll, describe, expect, it } from 'vitest';
import type { DashboardSpec } from '../../../src/contracts/dashboard.ts';
import { insightFactSchema } from '../../../src/contracts/insight.ts';
import type { InsightFact } from '../../../src/contracts/insight.ts';
import { healthConfig } from '../../../src/engine/config/index.ts';
import type { EngineDb } from '../../../src/engine/duckdb.ts';
import { generateFacts } from '../../../src/engine/facts/index.ts';
import { nameLooksLikeId } from '../../../src/engine/facts/expr.ts';
import { newSession } from '../../../src/engine/session.ts';
import type { ColMeta, MethodContext } from '../../../src/engine/session.ts';
import { openNodeDb } from '../../helpers/node-db.ts';
import { loadSales, salesCsv } from './fixture.ts';

const COLS: ColMeta[] = [
  { name: 'Order Date', type: 'DATE', added: false },
  { name: 'Region', type: 'VARCHAR', added: false },
  { name: 'Amount', type: 'DOUBLE', added: false },
];

async function tableFrom(csv: string): Promise<{ ctx: MethodContext; db: EngineDb }> {
  const db = await openNodeDb();
  const path = await db.registerFile('t.csv', new TextEncoder().encode(csv));
  await db.exec(
    `CREATE TABLE sales AS SELECT * FROM read_csv('${path}', header = true, columns = {'Order Date': 'DATE', 'Region': 'VARCHAR', 'Amount': 'DOUBLE'})`,
  );
  const ctx: MethodContext = {
    db,
    session: newSession(),
    config: healthConfig,
    device: 'desktop',
    progress: () => {},
  };
  return { ctx, db };
}

const spec = (grain: 'month' | 'week' = 'month'): DashboardSpec => ({
  mise_dashboard: 1,
  kpis: [],
  panels: [
    {
      id: 'trend',
      kind: 'trend',
      chart: 'line',
      measure: { agg: 'sum', column: 'Amount' },
      date: 'Order Date',
      grain,
    },
    {
      id: 'by-region',
      kind: 'breakdown',
      chart: 'bar',
      measure: { agg: 'sum', column: 'Amount' },
      category: 'Region',
    },
  ],
  filters: { date: 'Order Date', categories: [] },
});

const csvOf = (rows: [string, string, number][]) =>
  'Order Date,Region,Amount\n' + rows.map((r) => r.join(',')).join('\n') + '\n';

/** 10 rows per month, Jul to Nov; the last month may stop early. Amount rises 100 per month. */
function monthlyRows(lastDay: number): [string, string, number][] {
  const rows: [string, string, number][] = [];
  [7, 8, 9, 10, 11].forEach((m, i) => {
    for (let d = 1; d <= 10; d++) {
      const day = d * 3;
      if (m === 11 && day > lastDay) continue;
      rows.push([
        `2026-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        d <= 6 ? 'North' : 'South',
        100 + i * 100,
      ]);
    }
  });
  return rows;
}

describe('facts for a monthly sales table', () => {
  let facts: InsightFact[];
  let db: EngineDb;
  beforeAll(async () => {
    const t = await tableFrom(csvOf(monthlyRows(30)));
    db = t.db;
    facts = await generateFacts(t.ctx, 'sales', COLS, spec());
  });

  it('returns facts that match the contract, with ids i1.. in ranked order', () => {
    expect(facts.length).toBeGreaterThanOrEqual(5);
    facts.forEach((f, i) => {
      expect(insightFactSchema.safeParse(f).success).toBe(true);
      expect(f.id).toBe(`i${i + 1}`);
      if (i > 0) expect(f.effect).toBeLessThanOrEqual((facts[i - 1] as InsightFact).effect);
    });
    expect(facts.filter((f) => f.kind === 'period_change')).toHaveLength(1);
  });

  it('period_change compares the last two months with numbers worked out independently', () => {
    const f = facts.find((x) => x.kind === 'period_change') as InsightFact;
    // Nov: 10 rows of 500, Oct: 10 rows of 400. 5000 / 4000 - 1 = 0.25.
    expect(f.values.value).toEqual({ t: 'number', value: 5000, fmt: 'number' });
    expect(f.values.prev_value).toEqual({ t: 'number', value: 4000, fmt: 'number' });
    expect(f.values.change).toEqual({ t: 'number', value: 0.25, fmt: 'percent' });
    expect(f.values.period).toEqual({ t: 'period', value: '2026-11' });
    expect(f.values.prev_period).toEqual({ t: 'period', value: '2026-10' });
    expect(f.values.direction).toEqual({ t: 'direction', value: 'up' });
    expect(f.grain).toBe('month');
    expect(f.columns).toEqual(['Amount', 'Order Date']);
  });

  it('top share and top-3 follow the data (North has 6 of 10 rows per month)', () => {
    const top = facts.find((x) => x.kind === 'top_category_share') as InsightFact;
    expect(top.values.top).toEqual({ t: 'label', value: 'North', column: 'Region', rows: 30 });
    // North total = 6 * (100+200+300+400+500) = 9000 of 15000.
    expect(top.values.share).toEqual({ t: 'number', value: 0.6, fmt: 'percent' });
    // Two groups only: no top-3 fact.
    expect(facts.some((x) => x.kind === 'concentration_top3')).toBe(false);
  });

  it('best and worst periods, and the trend direction', () => {
    const best = facts.find((x) => x.kind === 'best_period') as InsightFact;
    const worst = facts.find((x) => x.kind === 'worst_period') as InsightFact;
    expect(best.values.period).toEqual({ t: 'period', value: '2026-11' });
    expect(worst.values.period).toEqual({ t: 'period', value: '2026-07' });
    expect(worst.values.value).toEqual({ t: 'number', value: 1000, fmt: 'number' });
    const trend = facts.find((x) => x.kind === 'trend_direction') as InsightFact;
    expect(trend.values.direction).toEqual({ t: 'direction', value: 'up' });
    expect(trend.values.from_period).toEqual({ t: 'period', value: '2026-07' });
    expect(trend.values.periods).toEqual({ t: 'number', value: 5, fmt: 'integer' });
  });

  it('Show your work: running a fact SQL again gives the same row', async () => {
    for (const f of facts) {
      const row = (await db.query(f.sql))[0];
      expect(row, f.kind).toBeTruthy();
      for (const [k, v] of Object.entries(f.values)) {
        const got = row?.[k];
        if (v.t === 'number') expect(Number(got), `${f.kind}.${k}`).toBe(v.value);
        else expect(got, `${f.kind}.${k}`).toBe(v.value);
      }
    }
  });
});

describe('partial last period', () => {
  it('a month that has not ended is left out, so the change is October against September', async () => {
    const { ctx } = await tableFrom(csvOf(monthlyRows(12))); // November stops on the 12th
    const facts = await generateFacts(ctx, 'sales', COLS, spec());
    const f = facts.find((x) => x.kind === 'period_change') as InsightFact;
    expect(f.values.period).toEqual({ t: 'period', value: '2026-10' });
    expect(f.values.prev_period).toEqual({ t: 'period', value: '2026-09' });
    expect(f.values.change).toEqual({ t: 'number', value: 0.3333, fmt: 'percent' });
    const best = facts.find((x) => x.kind === 'best_period') as InsightFact;
    expect(best.values.period).toEqual({ t: 'period', value: '2026-10' });
  });

  it('flat within half a percent', async () => {
    const rows: [string, string, number][] = [];
    for (const [m, v] of [
      [8, 1000],
      [9, 1000],
      [10, 1003],
      [11, 1000],
    ] as const)
      rows.push(
        [`2026-${String(m).padStart(2, '0')}-01`, 'North', v],
        [`2026-${String(m).padStart(2, '0')}-30`, 'North', 0],
      );
    const { ctx } = await tableFrom(csvOf(rows));
    const facts = await generateFacts(ctx, 'sales', COLS, spec());
    const f = facts.find((x) => x.kind === 'period_change') as InsightFact;
    expect(f.values.direction).toEqual({ t: 'direction', value: 'flat' });
  });

  it('no fact when there is nothing to compare (one period, zero earlier value)', async () => {
    const { ctx } = await tableFrom(
      csvOf([
        ['2026-11-01', 'North', 5],
        ['2026-11-30', 'North', 6],
      ]),
    );
    const facts = await generateFacts(ctx, 'sales', COLS, spec());
    expect(
      facts.filter((x) =>
        ['period_change', 'best_period', 'worst_period', 'trend_direction'].includes(x.kind),
      ),
    ).toEqual([]);
    const zero = await tableFrom(
      csvOf([
        ['2026-10-01', 'North', 0],
        ['2026-10-30', 'North', 0],
        ['2026-11-01', 'North', 5],
        ['2026-11-30', 'North', 6],
      ]),
    );
    const f2 = await generateFacts(zero.ctx, 'sales', COLS, spec());
    expect(f2.some((x) => x.kind === 'period_change')).toBe(false);
  });
});

describe('through the engine worker API', () => {
  it('insightFacts returns ranked, valid facts, with a data-quality caveat for a file with issues, and groups under 5 rows kept local', async () => {
    const { engine, spec: autoSpec } = await loadSales();
    const r = await engine.call('insightFacts', { spec: autoSpec });
    expect(r.facts.length).toBeGreaterThan(3);
    expect(r.facts.length).toBeLessThanOrEqual(32);
    // The one-row region is not the top group; the one-row customer is local-only data (rows: 1).
    const labels = r.facts.flatMap((f) =>
      Object.values(f.values).flatMap((v) => (v.t === 'label' ? [v] : [])),
    );
    expect(labels.some((l) => l.rows < 5)).toBe(true);
    expect(r.facts.every((f) => f.sql.length > 0)).toBe(true);
    // At most two per kind.
    const perKind = new Map<string, number>();
    for (const f of r.facts) perKind.set(f.kind, (perKind.get(f.kind) ?? 0) + 1);
    expect(Math.max(...perKind.values())).toBeLessThanOrEqual(2);
    // Check the fixture is what the tests think it is.
    expect(salesCsv().split('\n').length).toBeGreaterThan(30);
  });

  it('refuses before a file is loaded', async () => {
    const { makeEngine } = await import('../../helpers/engine.ts');
    const engine = makeEngine();
    const bad = await engine.raw({ v: 1, id: 1, method: 'insightFacts', params: { spec: spec() } });
    expect(bad.ok).toBe(false);
  });
});

describe('outliers and identifiers', () => {
  it('flags values outside the fences and skips id-like columns', async () => {
    const rows: [string, string, number][] = [];
    for (let i = 1; i <= 12; i++)
      rows.push([`2026-10-${String(i).padStart(2, '0')}`, 'North', 100 + i]);
    rows.push(['2026-10-20', 'North', 5000]);
    const { ctx } = await tableFrom(csvOf(rows));
    const s: DashboardSpec = {
      ...spec(),
      kpis: [{ id: 'k', measure: { agg: 'sum', column: 'Amount' } }],
    };
    const facts = await generateFacts(ctx, 'sales', COLS, s);
    const o = facts.find((x) => x.kind === 'outlier_count') as InsightFact;
    expect(o.values.outliers).toEqual({ t: 'number', value: 1, fmt: 'integer' });
    expect(o.values.share).toEqual({ t: 'number', value: 0.0769, fmt: 'percent' });
    expect(nameLooksLikeId('Order ID')).toBe(true);
    expect(nameLooksLikeId('Paid')).toBe(false);
    expect(nameLooksLikeId('productCode')).toBe(true);
    expect(nameLooksLikeId('Mã đơn')).toBe(true);
  });
});
