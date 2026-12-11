// The Insights panel: template sentences at once, AI sentences when a valid reply arrives, the AI-off switch (no request),
// the "What we send" text equals the posted bytes and shows their SHA-256, Show your work shows the SQL.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DashboardSpec } from '../../../src/contracts/dashboard.ts';
import type { InsightFact } from '../../../src/contracts/insight.ts';
import { InsightsPanel } from '../../../src/app/features/insights/InsightsPanel.tsx';
import { setAiOn, setAlias } from '../../../src/app/features/insights/aiSetting.ts';
import { sha256Hex } from '../../../src/insights/payload/index.ts';
import { setLocale } from '../../../src/locales/index.ts';

const spec: DashboardSpec = {
  mise_dashboard: 1,
  kpis: [],
  panels: [],
  filters: { date: null, categories: [] },
};
const columns = [
  { name: 'Region', semantic_type: 'category' as const },
  { name: 'Amount', semantic_type: 'measure' as const },
  { name: 'Order Date', semantic_type: 'date' as const },
  { name: 'Customer Email', semantic_type: 'category' as const },
];
const facts: InsightFact[] = [
  {
    id: 'i1',
    kind: 'top_category_share',
    columns: ['Region', 'Amount'],
    grain: null,
    values: {
      top: { t: 'label', value: 'North', column: 'Region', rows: 40 },
      share: { t: 'number', value: 0.425, fmt: 'percent' },
    },
    sql: 'SELECT region FROM sales -- CANARY_SQL',
    effect: 0.4,
  },
  {
    id: 'i2',
    kind: 'top_category_share',
    columns: ['Customer Email', 'Amount'],
    grain: null,
    values: {
      top: { t: 'label', value: 'CANARY_PII_a@example.com', column: 'Customer Email', rows: 1 },
      share: { t: 'number', value: 0.3, fmt: 'percent' },
    },
    sql: 'SELECT 2',
    effect: 0.3,
  },
];
const engine = { insightFacts: vi.fn(async () => ({ facts })) };

const reply = {
  insights: [
    {
      id: 'i1',
      en: 'The largest share, {{share}}, comes from {{top}}.',
      vi: '{{top}} dẫn đầu với {{share}} tổng.',
    },
  ],
};
let fetchMock: ReturnType<typeof vi.fn>;
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

beforeEach(() => {
  localStorage.clear();
  setAiOn(true);
  setAlias(false);
  setLocale('en');
  engine.insightFacts.mockClear();
  fetchMock = vi.fn(async () => answer(reply));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const mount = () =>
  render(<InsightsPanel engine={engine} spec={spec} columns={columns} dataKey="k1" />);

describe('InsightsPanel', () => {
  it('shows AI sentences with the AI tag, formatted by code, and hides the one-row group', async () => {
    mount();
    expect(await screen.findByText('The largest share, 42.5%, comes from North.')).toBeTruthy();
    const list = screen.getByRole('list', { name: 'Insights about your data' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(1); // the group of one row is not shown at all
    expect(within(list).getByText('Written by AI')).toBeTruthy();
    expect(screen.queryByText(/CANARY_PII/)).toBeNull();
  });

  it('the posted body is what the panel shows, and the panel shows its SHA-256', async () => {
    mount();
    await screen.findByText('The largest share, 42.5%, comes from North.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/insights');
    expect(init.method).toBe('POST');
    expect(Object.keys(init.headers as object)).toEqual(['content-type']); // no Authorization
    expect(init.credentials).toBe('omit');
    const posted = init.body as string;
    expect(posted).not.toMatch(/CANARY_|SELECT|example\.com/);
    fireEvent.click(screen.getByText('What we send', { selector: 'summary' }));
    await waitFor(() => expect(screen.getByTestId('what-we-send-body').textContent).toBe(posted));
    await waitFor(async () =>
      expect(screen.getByTestId('what-we-send-sha').textContent).toBe(await sha256Hex(posted)),
    );
  });

  it('AI off: templates, a Template tag, no request, and the panel says nothing is sent', async () => {
    setAiOn(false);
    mount();
    expect(
      await screen.findByText('North is the largest group in Region, with 42.5% of total Amount.'),
    ).toBeTruthy();
    expect(screen.getByText('Template')).toBeTruthy();
    expect(screen.getByText('AI is off. These sentences are templates.')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('What we send', { selector: 'summary' }));
    expect(screen.getByText('AI is off. Mise sends nothing.')).toBeTruthy();
  });

  it('the AI switch turns AI off at once and announces it', async () => {
    mount();
    await screen.findByText('The largest share, 42.5%, comes from North.');
    fireEvent.click(screen.getByText('What we send', { selector: 'summary' }));
    const sw = screen.getByRole('switch');
    expect(sw.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(sw);
    expect(
      await screen.findByText('North is the largest group in Region, with 42.5% of total Amount.'),
    ).toBeTruthy();
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');
    expect(
      screen.getAllByText('AI is off. Insights use template sentences.').length,
    ).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the switch made no new request
  });

  it('budget used up (fallback): templates with the paused notice, silently otherwise on error', async () => {
    fetchMock.mockImplementation(async () => answer({ fallback: true }));
    mount();
    expect(
      await screen.findByText('AI insights are paused. These sentences are templates.'),
    ).toBeTruthy();
    expect(screen.getByText('Template')).toBeTruthy();
    cleanup();
    fetchMock.mockImplementation(async () => answer({ error: 'x' }, 500));
    mount();
    expect(
      await screen.findByText('North is the largest group in Region, with 42.5% of total Amount.'),
    ).toBeTruthy();
    expect(screen.queryByText(/paused/)).toBeNull();
    expect(screen.getByText('Template')).toBeTruthy();
  });

  it('too many requests and offline give their own notice, with a retry that asks again', async () => {
    fetchMock.mockImplementationOnce(async () =>
      answer({ error: 'rate_limited' }, 429, { 'retry-after': '30' }),
    );
    mount();
    expect(await screen.findByText(/Too many requests just now/)).toBeTruthy();
    fireEvent.click(screen.getByText('Ask the AI again'));
    expect(await screen.findByText('The largest share, 42.5%, comes from North.')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('a reply with a digit never reaches the screen', async () => {
    fetchMock.mockImplementation(async () =>
      answer({
        insights: [
          { id: 'i1', en: 'North has 42% of {{share}}, {{top}}.', vi: '{{top}} chiếm {{share}}.' },
        ],
      }),
    );
    mount();
    expect(
      await screen.findByText('North is the largest group in Region, with 42.5% of total Amount.'),
    ).toBeTruthy();
    expect(screen.queryByText(/has 42%/)).toBeNull();
  });

  it('Vietnamese: sentences and tags in Vietnamese, numbers as vi-VN', async () => {
    setLocale('vi');
    mount();
    expect(await screen.findByText('North dẫn đầu với 42,5% tổng.')).toBeTruthy();
    expect(screen.getByText('Do AI viết')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Nhận định' })).toBeTruthy();
  });

  it('Show your work reveals the SQL, and hiding column names sends Column A', async () => {
    setAlias(true);
    mount();
    await screen.findByText('The largest share, 42.5%, comes from North.');
    const posted = (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string;
    expect(posted).toContain('"aliased":true');
    expect(posted).not.toContain('Region');
    fireEvent.click(screen.getByText('Show your work'));
    expect(screen.getByLabelText('SQL for this insight').textContent).toContain(
      'SELECT region FROM sales',
    );
  });
});
