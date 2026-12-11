// Facts -> payload -> (optional) AI phrasing -> sentences. Insights never wait for the network: the template sentences show at
// once, and AI sentences replace them when a valid reply arrives. With AI off nothing is built for sending and nothing is posted.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DashboardSpec } from '../../../contracts/dashboard.ts';
import type { InsightFact } from '../../../contracts/insight.ts';
import type { WorkerParams, WorkerResult } from '../../../contracts/worker.ts';
import { buildInsightPayload, sha256Hex } from '../../../insights/payload/index.ts';
import type { BuildResult, SchemaColumn } from '../../../insights/payload/index.ts';
import { selectFacts } from '../../../insights/select.ts';
import { resolveInsights } from '../../../insights/validator/index.ts';
import type { RenderedInsight } from '../../../insights/validator/index.ts';
import { postInsights } from '../../api/insights.ts';
import type { InsightsResult } from '../../api/insights.ts';

/** What the panel needs from the engine client. */
export interface InsightsEngine {
  insightFacts(params: WorkerParams<'insightFacts'>): Promise<WorkerResult<'insightFacts'>>;
}

export type Phase = 'loading' | 'ready' | 'error';
export type Notice = 'none' | 'off' | 'paused' | 'offline' | 'rate_limited';

export interface SendView {
  built: BuildResult;
  /** SHA-256 of `built.body`, lowercase hex; null until computed. */
  sha: string | null;
}

export interface InsightsState {
  phase: Phase;
  insights: RenderedInsight[];
  notice: Notice;
  /** True while a request for AI phrasing is in flight. */
  asking: boolean;
  /** What would be sent (null when AI is off: nothing is sent). */
  send: SendView | null;
  retry(): void;
}

export interface UseInsightsArgs {
  engine: InsightsEngine;
  spec: DashboardSpec;
  columns: readonly SchemaColumn[];
  dataKey: string;
  ai: boolean;
  alias: boolean;
}

const noticeFor = (r: InsightsResult | null): Notice =>
  r === null
    ? 'none'
    : r.kind === 'fallback'
      ? 'paused'
      : r.kind === 'offline'
        ? 'offline'
        : r.kind === 'rate_limited'
          ? 'rate_limited'
          : 'none';

export function useInsights({
  engine,
  spec,
  columns,
  dataKey,
  ai,
  alias,
}: UseInsightsArgs): InsightsState {
  const [facts, setFacts] = useState<{ key: string; list: InsightFact[] | 'error' } | null>(null);
  const [answers, setAnswers] = useState<ReadonlyMap<string, InsightsResult>>(new Map());
  const [shaOf, setShaOf] = useState<{ body: string; sha: string } | null>(null);
  const [nonce, setNonce] = useState(0);
  const asked = useRef(new Set<string>());

  const factsKey = `${dataKey}|${nonce}`;
  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const r = await engine.insightFacts({ spec });
        if (live) setFacts({ key: factsKey, list: selectFacts(r.facts) });
      } catch {
        if (live) setFacts({ key: factsKey, list: 'error' });
      }
    })();
    return () => {
      live = false;
    };
  }, [engine, spec, factsKey]);

  const current = facts && facts.key === factsKey ? facts.list : null;
  const list = current === null || current === 'error' ? [] : current;
  const built = useMemo(
    () => (ai && list.length > 0 ? buildInsightPayload(list, columns, { alias }) : null),
    [ai, list, columns, alias],
  );
  const body = built && built.ok ? built.body : null;

  useEffect(() => {
    if (body === null) return;
    let live = true;
    void (async () => {
      const sha = await sha256Hex(body);
      if (live) setShaOf({ body, sha });
    })();
    return () => {
      live = false;
    };
  }, [body]);

  useEffect(() => {
    if (body === null || asked.current.has(body)) return;
    asked.current.add(body);
    const ctl = new AbortController();
    void (async () => {
      const result = await postInsights(body, ctl.signal);
      if (ctl.signal.aborted) {
        asked.current.delete(body);
        return;
      }
      setAnswers((m) => new Map(m).set(body, result));
    })();
    // A newer body (or a retry) replaces this request; an answer that already arrived stays cached.
    return () => ctl.abort();
  }, [body, nonce]);

  const answer = body === null ? null : (answers.get(body) ?? null);
  const insights = useMemo(
    () =>
      resolveInsights(list, answer && answer.kind === 'reply' ? answer.reply : null, {
        payload: built && built.ok ? built.payload : null,
        aliasMap: built && built.ok ? built.aliasMap : {},
      }),
    [list, answer, built],
  );

  const retry = useCallback(() => {
    asked.current.clear();
    setAnswers(new Map());
    setNonce((n) => n + 1);
  }, []);

  const phase: Phase = current === null ? 'loading' : current === 'error' ? 'error' : 'ready';
  const notice: Notice = !ai ? 'off' : noticeFor(answer);
  const send: SendView | null =
    built === null
      ? null
      : { built, sha: shaOf && body !== null && shaOf.body === body ? shaOf.sha : null };
  return { phase, insights, notice, asking: body !== null && !answers.has(body), send, retry };
}
