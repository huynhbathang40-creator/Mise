// The payload builder (docs/05 steps 2 and 3, R8): local `InsightFact`s in, the strict `InsightPayload` out.
//  - small-cell suppression: a fact that names a group of fewer than MIN_GROUP_ROWS rows is dropped;
//  - PII mask: labels of personal-looking columns become `Item n`; an email-like header forces `Column A` aliases;
//  - only the columns the facts are about are listed; no rows, no SQL, no example values, no file or sheet names;
//  - the body is validated by the same strict schema the Function uses and must fit the 16 KB cap (lowest-ranked facts go first).
// Review gate: security-privacy-expert sign-off for any change (deny-listed for the Agent Console, ADR 0005).
import {
  INSIGHT_PAYLOAD_VERSION,
  MAX_FACTS,
  MIN_GROUP_ROWS,
  encodeInsightPayload,
} from '../../contracts/insight.ts';
import type {
  INSIGHT_SEMANTIC_TYPES,
  InsightFact,
  InsightPayload,
  PayloadFact,
  PayloadFactValue,
} from '../../contracts/insight.ts';
import {
  ItemMasker,
  columnIsPersonal,
  headerLooksPersonal,
  valueLooksPersonal,
} from './mask-pii.ts';

type Semantic = (typeof INSIGHT_SEMANTIC_TYPES)[number];

export interface SchemaColumn {
  name: string;
  semantic_type: Semantic;
}

export interface BuildOptions {
  /** The user's "alias column names" choice. */
  alias: boolean;
}

export type DropReason = 'small_cell' | 'bad_label' | 'unknown_column' | 'too_many' | 'too_big';

export interface BuiltPayload {
  ok: true;
  payload: InsightPayload;
  /** Exactly what is POSTed and what "What we send" shows. */
  body: string;
  bytes: number;
  /** Ids of the facts that are in the payload, in order. */
  sentIds: string[];
  dropped: { id: string; reason: DropReason }[];
  /** `Column B` to the real name, kept on the device so phrased sentences can be shown with real names. Empty when not aliased. */
  aliasMap: Record<string, string>;
  /** How many labels were replaced by `Item n`. */
  masked: number;
}
export type BuildResult = BuiltPayload | { ok: false; reason: 'no_facts' | 'invalid' | 'too_big' };

// eslint-disable-next-line no-control-regex -- control characters are rejected on purpose
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** `Column A` .. `Column Z`, `Column AA` .. (the contract allows one or two letters, so up to 702 columns). */
export function aliasName(i: number): string {
  const letter = (n: number) => String.fromCharCode(65 + n);
  return `Column ${i < 26 ? letter(i) : letter(Math.floor(i / 26) - 1) + letter(i % 26)}`;
}

export function buildInsightPayload(
  facts: readonly InsightFact[],
  schema: readonly SchemaColumn[],
  opts: BuildOptions,
): BuildResult {
  const semantic = new Map(schema.map((c) => [c.name, c.semantic_type]));
  const masker = new ItemMasker();
  const dropped: BuiltPayload['dropped'] = [];
  const colIndex = new Map<string, number>();
  const cols: SchemaColumn[] = [];
  const index = (name: string): number => {
    let i = colIndex.get(name);
    if (i === undefined) {
      i = cols.length;
      colIndex.set(name, i);
      cols.push({ name, semantic_type: semantic.get(name) ?? 'category' });
    }
    return i;
  };

  const kept: { id: string; fact: PayloadFact }[] = [];
  for (const f of facts) {
    if (kept.length >= MAX_FACTS) {
      dropped.push({ id: f.id, reason: 'too_many' });
      continue;
    }
    if (f.columns.some((c) => !semantic.has(c))) {
      dropped.push({ id: f.id, reason: 'unknown_column' });
      continue;
    }
    const values: Record<string, PayloadFactValue> = {};
    let reason: DropReason | null = null;
    for (const [k, v] of Object.entries(f.values)) {
      if (v.t !== 'label') {
        values[k] = v;
        continue;
      }
      if (v.rows < MIN_GROUP_ROWS) {
        reason = 'small_cell';
        break;
      }
      // By column (name, id, free text) and by the value itself: an email, phone or ID number in an innocent column is masked too.
      const personal =
        columnIsPersonal(v.column, semantic.get(v.column)) || valueLooksPersonal(v.value);
      const text = personal ? masker.mask(v.column, v.value) : v.value;
      if (text.length === 0 || text.length > 80 || CONTROL.test(text)) {
        reason = 'bad_label';
        break;
      }
      values[k] = { t: 'label', value: text, rows: v.rows };
    }
    if (reason !== null) {
      dropped.push({ id: f.id, reason });
      continue;
    }
    kept.push({
      id: f.id,
      fact: { id: f.id, kind: f.kind, columns: f.columns.map(index), grain: f.grain, values },
    });
  }
  if (kept.length === 0) return { ok: false, reason: 'no_facts' };

  // Names: real, unless the user chose aliases or a name could not be sent as it is.
  const usable = (n: string) =>
    n.length > 0 && n.length <= 128 && !CONTROL.test(n) && !headerLooksPersonal(n);
  const alias =
    opts.alias ||
    cols.some((c) => !usable(c.name)) ||
    new Set(cols.map((c) => c.name)).size !== cols.length;
  const aliasMap: Record<string, string> = {};
  const columns = cols.map((c, i) => {
    if (!alias) return c;
    const a = aliasName(i);
    aliasMap[a] = c.name;
    return { name: a, semantic_type: c.semantic_type };
  });

  // Fit the cap by dropping the lowest-ranked fact until the body is small enough.
  let take = kept.length;
  for (;;) {
    const chosen = kept.slice(0, take);
    const used = new Set(chosen.flatMap((k) => k.fact.columns));
    const remap = new Map([...used].sort((a, b) => a - b).map((old, n) => [old, n] as const));
    const input = {
      v: INSIGHT_PAYLOAD_VERSION,
      aliased: alias,
      columns: [...remap.keys()].map((old) => columns[old] as SchemaColumn),
      facts: chosen.map((k) => ({
        ...k.fact,
        columns: k.fact.columns.map((c) => remap.get(c) as number),
      })),
    };
    // Aliases follow the new order so they stay `Column A`, `Column B`, ... without gaps.
    const finalAliasMap: Record<string, string> = {};
    if (alias) {
      input.columns = input.columns.map((c, n) => {
        finalAliasMap[aliasName(n)] = aliasMap[c.name] as string;
        return { name: aliasName(n), semantic_type: c.semantic_type };
      });
    }
    const r = encodeInsightPayload(input);
    if (r.ok)
      return {
        ok: true,
        payload: r.payload,
        body: r.body,
        bytes: r.bytes,
        sentIds: chosen.map((k) => k.id),
        dropped: [
          ...dropped,
          ...kept.slice(take).map((k) => ({ id: k.id, reason: 'too_big' as const })),
        ],
        aliasMap: finalAliasMap,
        masked: masker.count,
      };
    if (r.status === 400 || take === 1)
      return { ok: false, reason: r.status === 400 ? 'invalid' : 'too_big' };
    take--;
  }
}
