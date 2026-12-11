// POST /api/insights with a mocked Anthropic client (no network, no paid eval, D4): payload checks (docs/09 C7), the budget,
// the Haiku default, Sonnet only on error or overload, a refusal ends in templates (D20), the validator drops digit-bearing
// sentences, and logs hold counts only.
import { describe, expect, it, vi } from 'vitest';
import insightsDefault, {
  config,
  makeInsightsHandler,
} from '../../../netlify/functions/insights.mts';
import type { InsightsDeps } from '../../../netlify/functions/insights.mts';
import type { CasStore } from '../../../netlify/functions/_lib/blobs.ts';
import { budgetKey, reserve } from '../../../netlify/functions/_lib/budget.ts';
import { MissingEnvError } from '../../../netlify/functions/_lib/env.ts';
import { SYSTEM_PROMPT } from '../../../netlify/functions/_lib/insights-prompt.ts';
import { INSIGHT_PAYLOAD_MAX_BYTES } from '../../../src/contracts/insight.ts';
import type { InsightKind, InsightPayload, PayloadFact } from '../../../src/contracts/insight.ts';

interface CallArgs {
  model: string;
  thinking: unknown;
  system: { text: string; cache_control: unknown }[];
  messages: unknown;
  output_config: { effort: string; format: { type: string } };
}
/** A payload with fields poked at by the tests. */
interface Loose {
  facts: { values: { top: Record<string, unknown> } }[];
}

const payload: InsightPayload = {
  v: 1,
  aliased: false,
  columns: [
    { name: 'Region', semantic_type: 'category' },
    { name: 'CANARY_HDR_abc', semantic_type: 'measure' },
    { name: 'Order Date', semantic_type: 'date' },
  ],
  facts: [
    {
      id: 'i1',
      kind: 'top_category_share',
      columns: [0, 1],
      grain: null,
      values: {
        top: { t: 'label', value: 'North', rows: 40 },
        share: { t: 'number', value: 0.425, fmt: 'percent' },
      },
    },
    {
      id: 'i2',
      kind: 'period_change',
      columns: [1, 2],
      grain: 'month',
      values: {
        change: { t: 'number', value: 0.128, fmt: 'percent' },
        period: { t: 'period', value: '2026-11' },
        direction: { t: 'direction', value: 'up' },
      },
    },
  ],
};

const GOOD = {
  insights: [
    {
      id: 'i1',
      en: '{{top}} leads with {{share}} of the total.',
      vi: '{{top}} dẫn đầu với {{share}} tổng.',
    },
    {
      id: 'i2',
      en: 'The total rose {{change}} in {{period}}.',
      vi: 'Tổng tăng {{change}} trong {{period}}.',
    },
  ],
};

function memoryStore(): CasStore & { data: Map<string, { value: unknown; v: number }> } {
  const data = new Map<string, { value: unknown; v: number }>();
  return {
    data,
    async read(key) {
      const h = data.get(key);
      return h ? { value: h.value, etag: String(h.v) } : null;
    },
    async write(key, value, when) {
      const h = data.get(key);
      if (
        'onlyIfNew' in when ? h !== undefined : h === undefined || String(h.v) !== when.onlyIfMatch
      )
        return false;
      data.set(key, { value, v: (h?.v ?? 0) + 1 });
      return true;
    },
  };
}

type Msg = {
  stop_reason: string;
  content: { type: string; text?: string }[];
  usage: Record<string, number>;
};
const message = (text: string, over: Partial<Msg> = {}): Msg => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text }],
  usage: {
    input_tokens: 2000,
    output_tokens: 300,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  },
  ...over,
});
const apiError = (status?: number) =>
  Object.assign(new Error('boom CANARY_ERR'), status === undefined ? {} : { status });

function setup(steps: (Msg | Error)[], opts: { limit?: number; key?: boolean } = {}) {
  const store = memoryStore();
  const logs: Record<string, unknown>[] = [];
  const create = vi.fn<(args: Record<string, unknown>) => Promise<Msg>>(async () => {
    const next = steps.shift();
    if (next === undefined) throw new Error('unexpected extra model call');
    if (next instanceof Error) throw next;
    return next;
  });
  const deps: InsightsDeps = {
    client: () => {
      if (opts.key === false) throw new MissingEnvError('ANTHROPIC_INSIGHTS_KEY');
      return { messages: { create } } as unknown as ReturnType<InsightsDeps['client']>;
    },
    reserve: (tokens) =>
      reserve('insights', tokens, {
        store,
        limit: opts.limit ?? 100_000,
        now: new Date('2026-12-11T10:00:00Z'),
      }),
    siteUrl: () => 'https://mise.test',
    now: () => 0,
    log: (l) => logs.push(l),
  };
  return { handler: makeInsightsHandler(deps), create, store, logs };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('https://mise.test/api/insights', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://mise.test', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const used = (store: ReturnType<typeof memoryStore>) =>
  (
    store.data.get(budgetKey('insights', new Date('2026-12-11T10:00:00Z')))?.value as
      { used: number } | undefined
  )?.used;

describe('POST /api/insights', () => {
  it('phrases the facts with Haiku and returns only valid sentences', async () => {
    const { handler, create, store, logs } = setup([message(JSON.stringify(GOOD))]);
    const res = await handler(post(payload));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual(GOOD);
    expect(create).toHaveBeenCalledTimes(1);
    const args = create.mock.calls[0]?.[0] as unknown as CallArgs;
    expect(args.model).toBe('claude-haiku-5-5');
    expect(args.thinking).toEqual({ type: 'disabled' }); // Haiku accepts it at effort low
    expect(args.output_config.effort).toBe('low');
    expect(args.output_config.format.type).toBe('json_schema');
    expect(args.system[0]?.text).toBe(SYSTEM_PROMPT);
    expect(args.system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(args.messages).toEqual([{ role: 'user', content: JSON.stringify(payload) }]); // exactly the posted payload
    expect(args).not.toHaveProperty('temperature');
    // The reservation was replaced by the real usage: 2000 + 300.
    expect(used(store)).toBe(2300);
    expect(logs).toEqual([
      expect.objectContaining({
        route: 'insights',
        outcome: 'ok',
        model: 'claude-haiku-5-5',
        kept: 2,
        rejected: 0,
        tokens: 2300,
      }),
    ]);
  });

  it('counts cached reads at 10 percent (D20)', async () => {
    const { handler, store } = setup([
      message(JSON.stringify(GOOD), {
        usage: {
          input_tokens: 100,
          output_tokens: 200,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 1000,
        },
      }),
    ]);
    await handler(post(payload));
    expect(used(store)).toBe(100 + 100 + 200);
  });

  it('keeps a good sentence and drops the one with a digit, a number word, an unknown id or a missing placeholder', async () => {
    const reply = {
      insights: [
        {
          id: 'i1',
          en: '{{top}} leads with 42% of the total {{share}}.',
          vi: '{{top}} dẫn đầu với {{share}} tổng.',
        },
        {
          id: 'i2',
          en: 'The total rose {{change}} in {{period}}.',
          vi: 'Tổng tăng {{change}} trong {{period}}.',
        },
        { id: 'i9', en: '{{share}}', vi: '{{share}}' },
      ],
    };
    const { handler, logs } = setup([message(JSON.stringify(reply))]);
    const body = (await (await handler(post(payload))).json()) as { insights: { id: string }[] };
    expect(body.insights.map((i) => i.id)).toEqual(['i2']);
    expect(logs[0]).toMatchObject({ outcome: 'ok', kept: 1, rejected: 2 });
    for (const bad of [
      'The total rose {{change}} in {{period}}, almost half.',
      'The total rose {{change}}.',
      'The total rose {{change}} in {{period}} ({{secret}}).',
    ]) {
      const r = { insights: [{ id: 'i2', en: bad, vi: 'Tổng tăng {{change}} trong {{period}}.' }] };
      const s = setup([message(JSON.stringify(r))]);
      expect(await (await s.handler(post(payload))).json()).toEqual({ fallback: true });
    }
  });

  it('answers { fallback: true } when nothing is valid or the reply is not JSON, and when the output was cut short', async () => {
    for (const m of [
      message('not json'),
      message('{"insights":"x"}'),
      message(JSON.stringify(GOOD), { stop_reason: 'max_tokens' }),
    ]) {
      const { handler, create } = setup([m]);
      const res = await handler(post(payload));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ fallback: true });
      expect(create).toHaveBeenCalledTimes(1); // no second model for a bad reply
    }
  });

  it('D20: a refusal is settled and stops: templates, no Sonnet', async () => {
    const { handler, create, store, logs } = setup([
      message('', { stop_reason: 'refusal', content: [] }),
    ]);
    const res = await handler(post(payload));
    expect(await res.json()).toEqual({ fallback: true });
    expect(create).toHaveBeenCalledTimes(1);
    expect(used(store)).toBe(2300); // a refused call is billed like any other
    expect(logs[0]).toMatchObject({ outcome: 'refused', model: 'claude-haiku-5-5' });
  });

  it.each([[529], [503], [429], [500], [undefined]])(
    'error or overload (%s): one try on claude-sonnet-5-5',
    async (status) => {
      const { handler, create, logs } = setup([
        apiError(status as number | undefined),
        message(JSON.stringify(GOOD)),
      ]);
      const res = await handler(post(payload));
      expect(await res.json()).toEqual(GOOD);
      expect(create.mock.calls.map((c) => (c[0] as { model: string }).model)).toEqual([
        'claude-haiku-5-5',
        'claude-sonnet-5-5',
      ]);
      expect(logs[0]).toMatchObject({ outcome: 'ok', model: 'claude-sonnet-5-5' });
      // Sonnet 5.5 400s on `thinking: disabled`; its thinking-off form is `between_tools`.
      expect((create.mock.calls[1]?.[0] as unknown as CallArgs).thinking).toEqual({
        type: 'between_tools',
      });
    },
  );

  it('Sonnet failing too gives templates; a 400 or 401 is not retried on another model', async () => {
    const both = setup([apiError(529), apiError(529)]);
    expect(await (await both.handler(post(payload))).json()).toEqual({ fallback: true });
    expect(both.create).toHaveBeenCalledTimes(2);
    for (const status of [400, 401, 403]) {
      const s = setup([apiError(status)]);
      expect(await (await s.handler(post(payload))).json()).toEqual({ fallback: true });
      expect(s.create).toHaveBeenCalledTimes(1);
    }
  });

  it('releases the reservation after an HTTP error, keeps it after a dropped connection', async () => {
    const http = setup([apiError(400)]);
    await http.handler(post(payload));
    expect(used(http.store)).toBe(0);
    const net = setup([apiError(undefined), apiError(undefined)]);
    await net.handler(post(payload));
    expect(used(net.store)).toBeGreaterThan(2000); // two reservations stay counted: fails safe
  });

  it('over the daily budget: templates, and the model is never called', async () => {
    const { handler, create, logs } = setup([message(JSON.stringify(GOOD))], { limit: 1000 });
    const res = await handler(post(payload));
    expect(await res.json()).toEqual({ fallback: true });
    expect(create).not.toHaveBeenCalled();
    expect(logs[0]).toMatchObject({ outcome: 'budget', reason: 'over_budget' });
  });

  it('a missing key is a 503 with no detail, and nothing is reserved', async () => {
    const { handler, store } = setup([], { key: false });
    const res = await handler(post(payload));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'unavailable' });
    expect(used(store)).toBeUndefined();
  });
});

describe('Origin check', () => {
  it.each([
    [{ origin: 'https://evil.test' }],
    [{ origin: 'null' }],
    [{ origin: 'https://mise.test/' }],
    [{ origin: '' }],
  ])('403 before the body is read or any budget is used (%j)', async (headers) => {
    const { handler, create, store } = setup([]);
    const res = await handler(post('{not json', headers));
    expect(res.status).toBe(403);
    expect(create).not.toHaveBeenCalled();
    expect(store.data.size).toBe(0);
  });
  it('403 when the request has no Origin header at all', async () => {
    const { handler } = setup([]);
    const req = new Request('https://mise.test/api/insights', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect((await handler(req)).status).toBe(403);
  });
});

describe('payload checks (docs/09 C7)', () => {
  it('rejects extra fields, nested rows, bad JSON, wrong type, wrong method', async () => {
    const { handler, create } = setup([]);
    const withExtra = { ...payload, rows: [['CANARY_CELL_1']] };
    expect((await handler(post(withExtra))).status).toBe(400);
    const nested = structuredClone(payload) as unknown as Loose;
    nested.facts[0]!.values.top.sample = ['CANARY_CELL_2'];
    expect((await handler(post(nested))).status).toBe(400);
    const small = structuredClone(payload) as unknown as Loose;
    small.facts[0]!.values.top.rows = 4; // under 5 rows
    expect((await handler(post(small))).status).toBe(400);
    expect((await handler(post('{nope'))).status).toBe(400);
    expect(
      (
        await handler(
          new Request('https://mise.test/api/insights', {
            method: 'POST',
            headers: { 'content-type': 'text/plain', origin: 'https://mise.test' },
            body: JSON.stringify(payload),
          }),
        )
      ).status,
    ).toBe(415);
    expect(
      (await handler(new Request('https://mise.test/api/insights', { method: 'GET' }))).status,
    ).toBe(405);
    expect(create).not.toHaveBeenCalled();
  });

  it('16 KB is accepted, 16 KB + 1 byte is 413 (by length header and by bytes read)', async () => {
    const { handler } = setup([message(JSON.stringify(GOOD))]);
    const pad = (n: number) => {
      const base = JSON.stringify(payload);
      return base + ' '.repeat(n - new TextEncoder().encode(base).byteLength);
    };
    expect((await handler(post(pad(INSIGHT_PAYLOAD_MAX_BYTES)))).status).toBe(200);
    expect((await handler(post(pad(INSIGHT_PAYLOAD_MAX_BYTES + 1)))).status).toBe(413);
    const chunked = new Request('https://mise.test/api/insights', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'https://mise.test' },
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(pad(INSIGHT_PAYLOAD_MAX_BYTES + 1)));
          c.close();
        },
      }),
      // @ts-expect-error duplex is required for a streamed body
      duplex: 'half',
    });
    expect((await handler(chunked)).status).toBe(413);
  });

  it('ignores an Authorization header and logs counts only (no payload text, no header, no error text)', async () => {
    const { handler, logs } = setup([apiError(400)]);
    await handler(
      post(payload, { authorization: 'Bearer CANARY_TOKEN', cookie: 'sb=CANARY_COOKIE' }),
    );
    const text = JSON.stringify(logs);
    for (const marker of [
      'CANARY_TOKEN',
      'CANARY_COOKIE',
      'CANARY_HDR',
      'North',
      'CANARY_ERR',
      'Region',
    ])
      expect(text).not.toContain(marker);
    expect(logs[0]).toMatchObject({ route: 'insights', facts: 2 });
  });
});

describe('route config', () => {
  it('is POST /api/insights with the per-IP rate limit (rule 1 of 2)', () => {
    expect(config).toMatchObject({
      path: '/api/insights',
      method: 'POST',
      rateLimit: { aggregateBy: ['ip', 'domain'] },
    });
    expect(typeof insightsDefault).toBe('function');
  });
});

describe('system prompt', () => {
  it('is long enough to cache, has no secret-looking text and keeps every kind', () => {
    expect(SYSTEM_PROMPT.length).toBeGreaterThan(512 * 3);
    expect(SYSTEM_PROMPT).not.toMatch(/sk-ant-|ANTHROPIC|Bearer /);
    for (const k of [
      'top_category_share',
      'concentration_top3',
      'period_change',
      'best_period',
      'trend_direction',
      'outlier_count',
      'data_quality',
    ])
      expect(SYSTEM_PROMPT).toContain(k);
  });
});

describe('prompt examples obey the rules they teach', () => {
  it('every example output has no digit and uses the required placeholders of its kind', async () => {
    const { sentenceProblems } = await import('../../../src/contracts/insight-rules.ts');
    const lines = SYSTEM_PROMPT.split('\n');
    let checked = 0;
    lines.forEach((line, i) => {
      if (!line.startsWith('Input fact: ')) return;
      const input = JSON.parse(line.slice('Input fact: '.length)) as {
        id: string;
        kind: InsightKind;
        columns: number[];
        grain: PayloadFact['grain'];
        values: PayloadFact['values'];
      };
      const out = JSON.parse((lines[i + 1] as string).slice('Output: '.length)) as {
        id: string;
        en: string;
        vi: string;
      };
      expect(out.id).toBe(input.id);
      for (const lang of ['en', 'vi'] as const)
        expect(sentenceProblems(out[lang], input, []), `${input.kind} ${lang}`).toEqual([]);
      checked++;
    });
    expect(checked).toBe(4);
  });
});
