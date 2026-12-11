// Profiling of one step table: named checks, the Health Score breakdown, issue cards (docs/02, ADR 0006).
// Every number comes from a SQL query whose text is kept on the issue it explains ("Show your work").
// Before and after cleaning run the same SQL: the step table is first rendered to text in the `mise_prof` view.
import type { IssueId } from '../../contracts/health-config.ts';
import { ISSUE_IDS } from '../../contracts/health-config.ts';
import type {
  ColumnHints,
  ColumnProfile,
  DateOrderCheck,
  Issue,
  NumberFormatCheck,
  Profile,
  SemanticType,
} from '../../contracts/profile.ts';
import { PROFILE_VERSION } from '../../contracts/profile.ts';
import { q, type NumberLabel } from '../../gen/sql/index.ts';
import type { Row } from '../duckdb.ts';
import { computeHealth, isGeneratedHeader, isIdLike, type HealthCounts } from '../health/score.ts';
import { isText, type ColMeta, type MethodContext } from '../session.ts';
import {
  DATE_CLASSES,
  DATE_PATTERNS,
  DUPLICATES_SQL,
  VIEW,
  columnStatsSql,
  compatibleLabels,
  dateClassParses,
  dateCountsSql,
  dateOrderSql,
  dateOrderVerdict,
  dateRangeSql,
  formatDiffSql,
  missingExamplesSql,
  notParsingExamplesSql,
  numberParses,
  numericStatsSql,
  outlierExamplesSql,
  outlierSql,
  resolvedOrder,
  textRangeSql,
  variantExamplesSql,
  type NumberCounts,
} from './checks.ts';

type Dominant = ColumnProfile['dominant_type'];
const num = (r: Row | undefined, k: string): number => Number(r?.[k] ?? 0);
const fin = (r: Row | undefined, k: string): number | null => {
  const v = r?.[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const str = (r: Row | undefined, k: string): string | null => {
  const v = r?.[k];
  return v === null || v === undefined ? null : String(v).slice(0, 256);
};

/** A column as text for the `mise_prof` view. DOUBLE (after fill or cap) is written without an exponent. */
function textExpr(c: ColMeta): string {
  if (isText(c)) return q(c.name);
  if (c.type === 'DOUBLE' || c.type === 'FLOAT')
    return `COALESCE(TRY_CAST(${q(c.name)} AS DECIMAL(38,10))::VARCHAR, ${q(c.name)}::VARCHAR)`;
  return `${q(c.name)}::VARCHAR`;
}

function semanticType(
  name: string,
  dominant: Dominant,
  idLike: boolean,
  distinct: number,
  nonmissing: number,
  numeric: ColumnHints['numeric'],
  min: string | null,
  max: string | null,
): SemanticType {
  if (dominant === 'date') return 'date';
  if (dominant === 'boolean') return 'boolean';
  if (idLike) return 'id';
  if (dominant === 'number') {
    const whole = numeric?.whole === true;
    if (whole && /year|yr|năm/i.test(name) && Number(min) >= 1900 && Number(max) <= 2100) return 'year';
    if (whole && nonmissing >= 20 && distinct >= nonmissing * 0.95) return 'id';
    if (whole && distinct <= 10) return 'category';
    return 'measure';
  }
  if (/country|province|city|tỉnh|quốc gia|thành phố/i.test(name)) return 'geo';
  if (distinct <= 2 && nonmissing > 0) return 'boolean';
  return distinct <= 50 ? 'category' : 'high_card_text';
}

interface ColumnWork {
  meta: ColMeta;
  index: number;
  id_like: boolean;
  sqls: string[];
  stats: Row;
  nonmissing: number;
  dominant: Dominant;
  parse: number;
  dateClass: Record<(typeof DATE_CLASSES)[number], number>;
  dateFormats: string[];
  dateOrder: DateOrderCheck | null;
  numberFormat: NumberFormatCheck | null;
  label: NumberLabel | null;
  profile: ColumnProfile;
}

export interface BuiltProfile {
  profile: Profile;
}

export async function buildProfile(ctx: MethodContext, stepNo: number): Promise<Profile> {
  const meta = ctx.session.steps[stepNo];
  if (!meta?.table) throw new Error('step table missing');
  const cols = meta.columns.filter((c) => !c.added);
  const { config, db } = ctx;
  const tokens = config.tokens.missing;
  const th = config.thresholds;
  const rows = meta.rows;

  await db.exec(
    `CREATE OR REPLACE TEMP VIEW ${VIEW} AS SELECT ${cols.map((c) => `${textExpr(c)} AS ${q(c.name)}`).join(', ') || '1 AS _none'} FROM ${meta.table}`,
  );
  const headerProblems = new Set(ctx.session.loaded?.header_problems ?? []);
  const work: ColumnWork[] = [];
  try {
    for (const [i, c] of cols.entries()) {
      ctx.progress('profile', i, cols.length);
      const sqls: string[] = [];
      const run = async (sql: string): Promise<Row> => {
        sqls.push(sql);
        return (await db.query(sql))[0] ?? {};
      };
      const stats = await run(columnStatsSql(c.name, tokens));
      const nonmissing = num(stats, 'nonmissing');
      const counts: NumberCounts = {
        nonmissing,
        n_plain: num(stats, 'n_plain'),
        n_en: num(stats, 'n_en'),
        n_eu: num(stats, 'n_eu'),
        n_space: num(stats, 'n_space'),
        n_apostrophe: num(stats, 'n_apostrophe'),
      };
      const lead0 = num(stats, 'lead0');
      // A column Mise already cast is canonical text (`1234.500`): its format is known, so it is never re-guessed.
      const typedNumeric = !isText(c) && /^(U?(TINY|SMALL|BIG|HUGE)?INT(EGER)?|DECIMAL\(.*\)|DOUBLE|FLOAT|REAL)$/i.test(c.type);
      const numParse = typedNumeric
        ? nonmissing
        : lead0 > 0
          ? 0
          : Math.max(counts.n_en, counts.n_eu, counts.n_space, counts.n_apostrophe);
      const boolParse = num(stats, 'n_bool');

      // Dates: only when the values look like they hold a 4-digit year and numbers do not explain the column.
      const dateClass = { ymd: 0, slash: 0, dash: 0, dot: 0, name: 0 };
      let dateFormats: string[] = [];
      if (nonmissing > 0 && num(stats, 'n_year') >= nonmissing * th.dominant_type_min_share && numParse < nonmissing * th.dominant_type_min_share) {
        const d = await run(dateCountsSql(c.name, tokens));
        for (const k of DATE_CLASSES) dateClass[k] = num(d, `c_${k}`);
        dateFormats = DATE_PATTERNS.filter((_, idx) => num(d, `p${idx}`) > 0).map((p) => p.format);
      }
      const dateParse = Math.max(...Object.values(dateClass));

      let dominant: Dominant = 'text';
      let parse = 0;
      const minShare = th.dominant_type_min_share * nonmissing;
      const best = Math.max(numParse, dateParse, boolParse);
      if (nonmissing > 0 && best >= minShare && best > 0) {
        if (best === numParse) [dominant, parse] = ['number', numParse];
        else if (best === dateParse) [dominant, parse] = ['date', dateParse];
        else [dominant, parse] = ['boolean', boolParse];
      }

      // date_order check: every column that is not numeric, so a minority of day/month dates is still seen.
      let dateOrder: DateOrderCheck | null = null;
      if (dominant !== 'number' && num(stats, 'n_year') > 0 && nonmissing > 0) {
        const o = await run(dateOrderSql(c.name, tokens));
        const counts2 = {
          n_numeric_dates: num(o, 'n_numeric_dates'),
          day_first_proof: num(o, 'day_first_proof'),
          month_first_proof: num(o, 'month_first_proof'),
          ambiguous: num(o, 'ambiguous'),
          same_either_way: num(o, 'same_either_way'),
          impossible: num(o, 'impossible'),
        };
        dateOrder = { verdict: dateOrderVerdict(counts2), ...counts2 };
      }

      // number_format check for numeric columns.
      let numberFormat: NumberFormatCheck | null = null;
      let label: NumberLabel | null = null;
      if (dominant === 'number') {
        const compat = compatibleLabels(counts);
        if (typedNumeric || (lead0 === 0 && counts.n_plain === nonmissing)) {
          numberFormat = { verdict: 'none_needed', label: 'none', candidates: [] };
          label = 'none';
        } else if (compat.length === 0) {
          numberFormat = { verdict: 'unparseable', label: null, candidates: [] };
        } else if (compat.length === 1) {
          label = compat[0] as NumberLabel;
          numberFormat = { verdict: 'evidence', label, candidates: [] };
        } else {
          const first = compat[0] as NumberLabel;
          let different = 0;
          for (const other of compat.slice(1))
            different += num(await run(formatDiffSql(c.name, tokens, first, other)), 'different');
          if (different === 0) {
            label = first;
            numberFormat = { verdict: 'equal', label, candidates: [] };
          } else numberFormat = { verdict: 'ambiguous', label: null, candidates: compat };
        }
      }

      // Typed statistics (only when the reading of the column is settled).
      let min: string | null = null;
      let max: string | null = null;
      let mean: number | null = null;
      let std: number | null = null;
      let q25: number | null = null;
      let q50: number | null = null;
      let q75: number | null = null;
      let numeric: ColumnHints['numeric'] = null;
      if (dominant === 'number' && label) {
        const s = await run(numericStatsSql(c.name, label));
        min = str(s, 'mn');
        max = str(s, 'mx');
        mean = fin(s, 'mean');
        std = fin(s, 'std');
        q25 = fin(s, 'q25');
        q50 = fin(s, 'q50');
        q75 = fin(s, 'q75');
        if (numberFormat && numberFormat.verdict !== 'unparseable' && parse === nonmissing && lead0 === 0) {
          const whole = s.whole === true;
          const intDigits = Math.max(1, num(s, 'int_digits'));
          const scale = whole ? 0 : num(s, 'frac_digits');
          if (intDigits + scale <= 38) numeric = { whole, precision: intDigits + scale, scale };
        }
      } else if (dominant === 'date') {
        const order = dateOrder ? resolvedOrder(dateOrder.verdict) : null;
        const blocked = dateOrder && (dateOrder.verdict === 'ambiguous' || dateOrder.verdict === 'conflict');
        if (!blocked) {
          const fmts = dateFormats.filter((f) => {
            const o = DATE_PATTERNS.find((p) => p.format === f);
            const numericOrder = f.indexOf('%d') < f.indexOf('%m') ? 'dmy' : 'mdy';
            return o && (o.cls === 'ymd' || o.cls === 'name' || (order ?? 'dmy') === numericOrder);
          });
          if (fmts.length > 0) {
            const s = await run(dateRangeSql(c.name, tokens, fmts));
            min = str(s, 'mn');
            max = str(s, 'mx');
          }
        }
      } else if (nonmissing > 0) {
        const s = await run(textRangeSql(c.name, tokens));
        min = str(s, 'mn');
        max = str(s, 'mx');
      }

      const idLike = isIdLike(c.name, config);
      const distinct = num(stats, 'distinct_approx');
      const hints: ColumnHints = {
        padded: num(stats, 'padded'),
        pseudo_null: num(stats, 'pseudo_null'),
        case_variants: num(stats, 'd_lower') < num(stats, 'd_exact'),
        date_formats: dateFormats,
        numeric,
      };
      const profile: ColumnProfile = {
        index: i,
        name: c.name,
        engine_type: c.type,
        dominant_type: dominant,
        semantic_type: semanticType(c.name, dominant, idLike, distinct, nonmissing, numeric, min, max),
        id_like: idLike,
        count: rows,
        missing: num(stats, 'missing'),
        distinct_approx: distinct,
        min,
        max,
        mean,
        std,
        q25,
        q50,
        q75,
        date_order: dateOrder,
        number_format: numberFormat,
        hints,
      };
      work.push({ meta: c, index: i, id_like: idLike, sqls, stats, nonmissing, dominant, parse, dateClass, dateFormats, dateOrder, numberFormat, label, profile });
    }

    // ----- Table-level and issue-level checks -----
    const dupSql = DUPLICATES_SQL;
    const dup = cols.length > 0 ? ((await db.query(dupSql))[0] ?? {}) : {};
    const dupAffected = cols.length > 0 ? num(dup, 'n') - num(dup, 'n_distinct') : 0;

    const issues: Issue[] = [];
    const examples = async (sql: string): Promise<string[]> =>
      (await db.query(sql)).map((r) => String(r.v ?? r.canon ?? '')).slice(0, 3);
    const joined = (w: ColumnWork, extra: string[] = []) => [...w.sqls, ...extra].join(';\n\n');

    const counts: HealthCounts = {
      missing_values: { affected: 0, denominator: rows * cols.length },
      duplicate_rows: { affected: dupAffected, denominator: rows },
      wrong_or_mixed_types: { affected: 0, denominator: cols.length },
      outliers: { affected: 0, denominator: 0 },
      inconsistent_categories: { affected: 0, denominator: 0 },
      structure: { affected: 0, denominator: cols.length },
    };
    const add = (id: IssueId, column: string | null, affected: number, ex: string[], sql: string, fix: string | null) =>
      issues.push({ id, column, affected_count: affected, example_values: ex, sql, fix_step: fix });

    for (const w of work) {
      const p = w.profile;
      // missing values
      counts.missing_values.affected += p.missing;
      if (p.missing > 0) {
        const pseudo = p.hints?.pseudo_null ?? 0;
        const ex = pseudo > 0 ? await examples(missingExamplesSql(w.meta.name, tokens)) : [];
        add('missing_values', w.meta.name, p.missing, ex, joined(w), pseudo > 0 ? 'nullify_tokens' : null);
      }
      // wrong or mixed types
      if (w.dominant !== 'text' && w.nonmissing > 0) {
        const bad = w.nonmissing - w.parse;
        if (bad / w.nonmissing > th.types_unparseable_share) {
          counts.wrong_or_mixed_types.affected += 1;
          const parses =
            w.dominant === 'number'
              ? numberParses((['en', 'eu', 'space', 'apostrophe'] as const).reduce((a, l) => (num(w.stats, `n_${l}`) > num(w.stats, `n_${a}`) ? l : a), 'en' as 'en' | 'eu' | 'space' | 'apostrophe'))
              : w.dominant === 'date'
                ? dateClassParses(DATE_CLASSES.reduce((a, k) => (w.dateClass[k] > w.dateClass[a] ? k : a), 'ymd'))
                : "lower(s) IN ('true', 'false')";
          const exSql = notParsingExamplesSql(w.meta.name, tokens, parses);
          add('wrong_or_mixed_types', w.meta.name, bad, await examples(exSql), joined(w, [exSql]), w.dominant === 'date' ? 'parse_date' : w.dominant === 'number' ? 'cast' : 'cast');
        }
      }
      // inconsistent categories (text columns only)
      if (w.dominant === 'text') {
        counts.inconsistent_categories.denominator += 1;
        const padded = p.hints?.padded ?? 0;
        const variants = Math.max(0, num(w.stats, 'd_exact') - num(w.stats, 'd_lower'));
        if (padded > 0 || p.hints?.case_variants) {
          counts.inconsistent_categories.affected += 1;
          const exSql = variantExamplesSql(w.meta.name, tokens);
          add('inconsistent_categories', w.meta.name, padded + variants, await examples(exSql), joined(w, [exSql]), p.hints?.case_variants ? 'standardize_case' : 'trim');
        }
      }
      // outliers: numeric, not an identifier, format settled
      const settled = w.numberFormat && w.numberFormat.verdict !== 'ambiguous' && w.numberFormat.verdict !== 'unparseable';
      if (w.dominant === 'number' && !w.id_like && settled && w.label && w.nonmissing > 0) {
        counts.outliers.denominator += w.nonmissing;
        const sql = outlierSql(w.meta.name, w.label, th.outlier_iqr_k);
        const o = (await db.query(sql))[0] ?? {};
        const nOut = num(o, 'n_outliers');
        counts.outliers.affected += nOut;
        if (nOut > 0) {
          const exSql = outlierExamplesSql(w.meta.name, w.label, th.outlier_iqr_k);
          add('outliers', w.meta.name, nOut, await examples(exSql), [sql, exSql].join(';\n\n'), 'flag_outliers');
        }
      }
      // structure
      const reasons: string[] = [];
      if (w.nonmissing === 0 && rows > 0) reasons.push('all values missing');
      if (headerProblems.has(w.meta.name) || isGeneratedHeader(w.meta.name)) reasons.push('blank, repeated or generated header');
      if (reasons.length > 0) {
        counts.structure.affected += 1;
        add('structure', w.meta.name, w.nonmissing === 0 ? rows : 1, [w.meta.name.slice(0, 256)], joined(w), null);
      }
    }
    if (dupAffected > 0) add('duplicate_rows', null, dupAffected, [], dupSql, 'dedupe');

    const ambiguousDates = work
      .filter((w) => w.dominant === 'date' && w.dateOrder && (w.dateOrder.verdict === 'ambiguous' || w.dateOrder.verdict === 'conflict'))
      .map((w) => w.meta.name);
    const ambiguousNumbers = work.filter((w) => w.numberFormat?.verdict === 'ambiguous').map((w) => w.meta.name);
    const order = new Map(ISSUE_IDS.map((id, i) => [id, i]));
    issues.sort((a, b) => (order.get(a.id) as number) - (order.get(b.id) as number));

    return {
      mise_profile: PROFILE_VERSION,
      step: stepNo,
      rows,
      columns: work.map((w) => w.profile),
      issues,
      health: computeHealth(
        counts,
        { rows, columns: cols.length, provisional: ambiguousDates.length > 0 || ambiguousNumbers.length > 0 },
        config,
      ),
      ambiguous_date_columns: ambiguousDates,
      ambiguous_number_columns: ambiguousNumbers,
    };
  } finally {
    await db.exec(`DROP VIEW IF EXISTS ${VIEW}`);
  }
}
