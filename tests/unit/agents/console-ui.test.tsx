// Agent Console UI: gate states, text rendering, the diff helper (docs/08 AC1.8; CN63-CN68 at unit level).
// Owner: agent-console-engineer. E2E + axe on phones are QA's (team rule 6).
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lineDiff, withContext } from '../../../src/agents/console/diff.ts';
import { DiffView } from '../../../src/agents/console/DiffView.tsx';
import { parseSse } from '../../../src/app/api/agents.ts';
import type * as AgentsApiModule from '../../../src/app/api/agents.ts';

type AgentsApi = typeof AgentsApiModule;

const listAgents = vi.fn();
vi.mock('../../../src/app/api/agents.ts', async (orig) => ({
  ...(await orig<AgentsApi>()),
  listAgents: () => listAgents(),
}));
vi.mock('../../../src/app/api/auth.ts', () => ({
  logInWithEmail: vi.fn(),
  continueWithGoogle: vi.fn(),
  logOut: vi.fn(async () => ({ ok: true })),
}));
const consoleLoaded = vi.fn();
vi.mock('../../../src/agents/console/Console.tsx', () => ({
  default: () => {
    consoleLoaded();
    return <p>CONSOLE</p>;
  },
}));

afterEach(() => {
  cleanup();
  listAgents.mockReset();
  consoleLoaded.mockReset();
});

async function renderGate() {
  const { Gate } = await import('../../../src/agents/gate.tsx');
  return render(<Gate />);
}

describe('gate', () => {
  it('CN64: shows only the checking state until the probe answers', async () => {
    listAgents.mockReturnValue(new Promise(() => undefined));
    await renderGate();
    expect(screen.getByRole('status').textContent).toMatch(/Checking/);
    expect(consoleLoaded).not.toHaveBeenCalled();
  });

  it('CN63: a 403 shows "not available" and never loads the console chunk', async () => {
    listAgents.mockResolvedValue({ ok: false, error: { kind: 'forbidden' } });
    await renderGate();
    await screen.findByText(/Not available/);
    expect(consoleLoaded).not.toHaveBeenCalled();
  });

  it('CN65: signed out shows the owner sign-in (no sign-up link); network errors are "couldn’t check", never denied', async () => {
    listAgents.mockResolvedValue({ ok: false, error: { kind: 'signed-out' } });
    const a = await renderGate();
    await screen.findByText('Owner sign-in');
    expect(screen.queryByText(/sign up/i)).toBeNull();
    a.unmount();
    listAgents.mockResolvedValue({ ok: false, error: { kind: 'unavailable', code: 'network' } });
    await renderGate();
    await screen.findByText(/couldn’t check/);
    expect(screen.queryByText(/Not available/)).toBeNull();
  });

  it('loads the console only after a 200', async () => {
    listAgents.mockResolvedValue({ ok: true, data: { agents: [], spend: { todayTokens: 0, todayBudget: 300000, monthTokens: 0 }, githubTokenDaysLeft: null, pendingProposals: 0 } });
    await renderGate();
    await waitFor(() => expect(consoleLoaded).toHaveBeenCalled());
  });
});

describe('diff and rendering', () => {
  it('computes a line diff with context', () => {
    const d = lineDiff('a\nb\nc\nd\ne\nf\ng\nh\ni', 'a\nb\nc\nd\nE\nf\ng\nh\ni');
    expect(d?.filter((l) => l.kind !== 'same').map((l) => `${l.kind}:${l.text}`)).toEqual(['add:E', 'del:e']);
    expect(withContext(d ?? [], 1).filter((l) => l !== null)).toHaveLength(4);
    expect(lineDiff(null, 'x')?.map((l) => l.kind)).toEqual(['add']);
  });

  it('CN68: diff content renders as text, never as HTML', () => {
    const { container } = render(
      <DiffView file={{ path: 'docs/x.md', action: 'create', content: '<img src=x onerror=alert(1)><script>x</script>', baseContent: null }} flaggedLines={new Set([1])} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('parses SSE events across chunk boundaries', () => {
    const one = parseSse('event: text\ndata: {"delta":"a"}\n\nevent: te');
    expect(one.events).toEqual([{ event: 'text', data: { delta: 'a' } }]);
    const two = parseSse(`${one.rest}xt\ndata: {"delta":"b"}\n\n`);
    expect(two.events).toEqual([{ event: 'text', data: { delta: 'b' } }]);
  });
});
