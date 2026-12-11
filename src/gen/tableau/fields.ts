// Tableau calculated fields emitter: `tableau/calculated_fields.md` for Analysis > Create Calculated Field
// (docs/04 §3, D6). Pure and deterministic. Fields refer to the flat `clean_<kit>.csv`, so every field name exists.
// LOD rules from knowledge/bi-expert/docs/tableau-calculations-reference.md: percent of total is
// `SUM([M]) / MIN({FIXED : SUM([M])})` (never ATTR inside an LOD), and every table calc carries "Compute using".
import type { RecipeStep } from '../../contracts/recipe.ts';
import { GenError } from '../errors.ts';
import { type StarPlan, uniqueName } from '../kit/plan.ts';

export type TableauKind = 'aggregate' | 'lod' | 'table_calc' | 'row';

export interface TableauField {
  name: string;
  kind: TableauKind;
  formula: string;
  description: { en: string; vi: string };
  computeUsing: string | null;
}

// eslint-disable-next-line no-control-regex -- removing control characters is the point
const BREAKS = /[\u0000-\u001f\u007f\u0085\u2028\u2029]+/g;

/** `[Order Date]`, with `]` doubled. */
export function tabField(name: string): string {
  return `[${name.replace(BREAKS, ' ').replaceAll(']', ']]')}]`;
}

export const TABLEAU_FUNCTIONS = new Set([
  'ABS',
  'AVG',
  'COUNTD',
  'IIF',
  'LOOKUP',
  'MIN',
  'PERCENTILE',
  'SUM',
  'YEAR',
  'ZN',
]);

export const MAX_TABLEAU_MEASURES = 3;

/** Outlier steps in the recipe, by column, so the "Is Outlier" field uses the same k. */
function outlierK(steps: readonly RecipeStep[]): Map<string, number> {
  const k = new Map<string, number>();
  for (const s of steps) if (s.op === 'flag_outliers' && s.recompute) k.set(s.column, s.k);
  return k;
}

export function planTableauFields(
  plan: StarPlan,
  steps: readonly RecipeStep[] = [],
): TableauField[] {
  const taken = new Set(plan.columns.map((c) => c.name));
  const out: TableauField[] = [];
  const add = (f: TableauField) => {
    const name = uniqueName(
      f.name.replace(BREAKS, ' ').trim(),
      new Set([...taken, ...out.map((x) => x.name)]),
    );
    out.push({ ...f, name });
  };
  const ks = outlierK(steps);
  const measures = plan.measures.slice(0, MAX_TABLEAU_MEASURES);
  const firstDim = plan.dims[0]?.column ?? null;

  for (const m of measures) {
    const M = tabField(m);
    add({
      name: `Total ${m}`,
      kind: 'aggregate',
      formula: `SUM(${M})`,
      description: { en: `Sum of ${m}.`, vi: `Tổng của ${m}.` },
      computeUsing: null,
    });
    add({
      name: `${m} % of Total`,
      kind: 'lod',
      formula: `SUM(${M}) / MIN({FIXED : SUM(${M})})`,
      description: {
        en: `Share of ${m} in the view, out of all rows (the FIXED total ignores view filters, except context filters).`,
        vi: `Tỷ trọng của ${m} trong view so với tổng của mọi dòng (tổng FIXED bỏ qua bộ lọc của view, trừ context filter).`,
      },
      computeUsing: null,
    });
    if (firstDim !== null)
      add({
        name: `${m} by ${firstDim} (fixed)`,
        kind: 'lod',
        formula: `{FIXED ${tabField(firstDim)} : SUM(${M})}`,
        description: {
          en: `Total ${m} of the row's ${firstDim}, whatever is in the view.`,
          vi: `Tổng ${m} theo ${firstDim} của dòng đó, không phụ thuộc vào view.`,
        },
        computeUsing: null,
      });
    if (plan.date) {
      const z = `ZN(SUM(${M}))`;
      add({
        name: `${m} YoY %`,
        kind: 'table_calc',
        formula: `(${z} - LOOKUP(${z}, -1)) / ABS(LOOKUP(${z}, -1))`,
        description: {
          en: `Change of ${m} against the previous year. Put YEAR(${plan.date.column}) in the view.`,
          vi: `Mức thay đổi của ${m} so với năm trước. Đặt YEAR(${plan.date.column}) vào view.`,
        },
        computeUsing: `YEAR(${tabField(plan.date.column)})`,
      });
    }
    const k = ks.get(m);
    if (k !== undefined) {
      const q = (p: number) => `{FIXED : PERCENTILE(${M}, ${p})}`;
      const iqr = `(${q(0.75)} - ${q(0.25)})`;
      add({
        name: `${m} Is Outlier`,
        kind: 'row',
        formula: `${M} < ${q(0.25)} - ${k} * ${iqr} OR ${M} > ${q(0.75)} + ${k} * ${iqr}`,
        description: {
          en: `True when ${m} is outside the IQR fences (k = ${k}) of the cleaned data. Mise computed its fences before later steps, so counts can differ if a later step changed the rows.`,
          vi: `Đúng khi ${m} nằm ngoài hàng rào IQR (k = ${k}) của dữ liệu đã làm sạch. Mise tính hàng rào trước các bước sau, nên số đếm có thể khác nếu một bước sau đã đổi các dòng.`,
        },
        computeUsing: null,
      });
    }
  }

  if (measures.length >= 2) {
    const [a, b] = measures as [string, string];
    add({
      name: `${a} per ${b}`,
      kind: 'aggregate',
      formula: `IIF(SUM(${tabField(b)}) = 0, NULL, SUM(${tabField(a)}) / SUM(${tabField(b)}))`,
      description: {
        en: `Total ${a} divided by total ${b}; empty when total ${b} is 0.`,
        vi: `Tổng ${a} chia cho tổng ${b}; để trống khi tổng ${b} bằng 0.`,
      },
      computeUsing: null,
    });
  }

  for (const id of plan.ids.slice(0, 3))
    add({
      name: `Distinct ${id}`,
      kind: 'aggregate',
      formula: `COUNTD(${tabField(id)})`,
      description: {
        en: `Number of different values of ${id}.`,
        vi: `Số giá trị khác nhau của ${id}.`,
      },
      computeUsing: null,
    });
  return out;
}

/**
 * Lint (docs/04 §3): balanced (), {} and [], only allow-listed functions, every field reference is a column of the
 * flat table or another calculated field, no ATTR or table calc inside an LOD, every table calc has Compute using.
 */
export function lintTableau(fields: readonly TableauField[], plan: StarPlan): string[] {
  const known = new Set([...plan.columns.map((c) => c.name), ...fields.map((f) => f.name)]);
  const errs: string[] = [];
  for (const f of fields) {
    const refs: string[] = [];
    const s = f.formula.replace(/\[((?:[^\]]|\]\])*)\]/g, (_, n: string) => {
      refs.push(n.replaceAll(']]', ']'));
      return '[]';
    });
    for (const r of refs) if (!known.has(r)) errs.push(`${f.name}: unknown field [${r}]`);
    for (const [o, c] of [
      ['(', ')'],
      ['{', '}'],
      ['[', ']'],
    ] as const)
      if (s.split(o).length !== s.split(c).length) errs.push(`${f.name}: unbalanced ${o}${c}`);
    for (const fn of s.matchAll(/\b([A-Z_]+)\s*\(/g))
      if (!TABLEAU_FUNCTIONS.has(fn[1] as string))
        errs.push(`${f.name}: unknown function ${fn[1]}`);
    for (const lod of s.matchAll(/\{([^{}]*)\}/g)) {
      if (/\bATTR\s*\(/.test(lod[1] as string))
        errs.push(`${f.name}: ATTR is not supported inside an LOD`);
      if (/\b(LOOKUP|RUNNING_\w+|WINDOW_\w+|INDEX|TOTAL)\s*\(/.test(lod[1] as string))
        errs.push(`${f.name}: table calc inside an LOD`);
    }
    if (f.kind === 'table_calc' && !f.computeUsing)
      errs.push(`${f.name}: table calc needs Compute using`);
  }
  return errs;
}

function mdText(s: string): string {
  return s
    .replace(BREAKS, ' ')
    .replaceAll('\\', '\\\\')
    .replace(/([`*_#|<>[\]])/g, '\\$1');
}

export function renderCalculatedFieldsMd(plan: StarPlan, fields: readonly TableauField[]): string {
  const lines = [
    '# Tableau calculated fields',
    '',
    `Generated by Mise from your data, not by AI. Connect Tableau to \`data/${plan.flatTable}.csv\` (Text file), then for`,
    'each field below: **Analysis > Create Calculated Field**, type the name, paste the formula, OK.',
    '',
    'Tạo bởi Mise từ dữ liệu của bạn, không phải AI. Kết nối Tableau với tệp trên (Text file), rồi với từng trường bên dưới:',
    '**Analysis > Create Calculated Field**, nhập tên, dán công thức, bấm OK.',
    '',
  ];
  for (const f of fields) {
    // The formula sits in a fenced block; a fence longer than any backtick run inside keeps it intact.
    const longest = Math.max(0, ...[...f.formula.matchAll(/`+/g)].map((m) => m[0].length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    lines.push(`## ${mdText(f.name)}`, '', fence, f.formula.replace(BREAKS, ' '), fence, '');
    lines.push(`- EN: ${mdText(f.description.en)}`, `- VI: ${mdText(f.description.vi)}`);
    if (f.computeUsing)
      lines.push(
        `- **Compute using: ${mdText(f.computeUsing)}** (table calculation: right-click the field in the view > Compute Using).`,
        `- **Tính theo (Compute using): ${mdText(f.computeUsing)}** (phép tính bảng: nhấp phải vào trường trong view > Compute Using).`,
      );
    lines.push('');
  }
  return lines.join('\n');
}

export function emitCalculatedFields(
  plan: StarPlan,
  steps: readonly RecipeStep[] = [],
): { fields: TableauField[]; text: string } {
  const fields = planTableauFields(plan, steps);
  const errs = lintTableau(fields, plan);
  if (errs.length > 0) throw new GenError('INVALID_MODEL', `Tableau lint: ${errs.join('; ')}`);
  return { fields, text: renderCalculatedFieldsMd(plan, fields) };
}
