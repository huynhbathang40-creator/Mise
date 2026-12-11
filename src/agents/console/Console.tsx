// The console (loaded only after GET /api/agents/list answered 200). Owner: agent-console-engineer.
// Tabs: Agents | Chat | Proposals (docs/ux/03-screens.md §10). Nothing is stored in localStorage, sessionStorage,
// IndexedDB or Cache Storage: conversations live in Blobs on the server, unsent text only in memory.
import { useCallback, useEffect, useRef, useState } from 'react';
import { listAgents } from '../../app/api/agents.ts';
import type { ConsoleError } from '../../app/api/agents.ts';
import type { ListResponse } from '../../contracts/proposal.ts';
import { at } from './strings.ts';
import { AgentsTab } from './AgentsTab.tsx';
import { ChatTab } from './ChatTab.tsx';
import { ProposalsTab } from './ProposalsTab.tsx';

type Tab = 'agents' | 'chat' | 'proposals';

export interface ConsoleProps {
  initial: ListResponse;
  onAuthLost: (e: ConsoleError) => void;
  onSignOut: () => void;
}

/** 401/403 anywhere ends the console view (state dropped); other errors stay local to the screen. */
export function isAuthLoss(e: ConsoleError): boolean {
  return e.kind === 'unauthorized' || e.kind === 'forbidden' || e.kind === 'signed-out';
}

export default function Console({ initial, onAuthLost, onSignOut }: ConsoleProps) {
  const [list, setList] = useState(initial);
  const [tab, setTab] = useState<Tab>('agents');
  const [chatAgent, setChatAgent] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  const refresh = useCallback(async () => {
    const r = await listAgents();
    if (r.ok) setList(r.data);
    else if (isAuthLoss(r.error)) onAuthLost(r.error);
  }, [onAuthLost]);

  const fail = useCallback(
    (e: ConsoleError) => {
      if (isAuthLoss(e)) onAuthLost(e);
    },
    [onAuthLost],
  );

  const spend = list.spend;
  const fmt = (n: number | null) => (n === null ? at('agents.spend.unknown') : n.toLocaleString());
  const tabs: Tab[] = ['agents', 'chat', 'proposals'];
  return (
    <div>
      <header className="glass-bar">
        <h1 ref={heading} tabIndex={-1}>
          {at('agents.title')}
        </h1>
        <p className="text-footnote" aria-live="polite">
          {at('agents.spend', { used: fmt(spend.todayTokens), budget: spend.todayBudget.toLocaleString(), month: fmt(spend.monthTokens) })}
        </p>
        <meter min={0} max={spend.todayBudget} value={spend.todayTokens ?? 0} aria-label={at('agents.spend', { used: fmt(spend.todayTokens), budget: spend.todayBudget.toLocaleString(), month: fmt(spend.monthTokens) })} />
        {list.githubTokenDaysLeft !== null && list.githubTokenDaysLeft <= 14 && (
          <p className="badge badge-amber" role="status">
            {at('agents.github.expiring', { days: list.githubTokenDaysLeft })}
          </p>
        )}
        <button className="btn btn-secondary" type="button" onClick={onSignOut}>
          {at('agents.signout')}
        </button>
      </header>
      <nav aria-label={at('agents.title')}>
        <div role="tablist">
          {tabs.map((t) => (
            <button
              key={t}
              id={`tab-${t}`}
              role="tab"
              type="button"
              className="tab"
              aria-selected={tab === t}
              aria-controls={`panel-${t}`}
              onClick={() => setTab(t)}
            >
              {at(`agents.tab.${t}`)}
              {t === 'proposals' && list.pendingProposals > 0 ? ` (${list.pendingProposals})` : ''}
            </button>
          ))}
        </div>
      </nav>
      <section id={`panel-${tab}`} role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'agents' && (
          <AgentsTab
            agents={list.agents}
            onChat={(name) => {
              setChatAgent(name);
              setTab('chat');
            }}
          />
        )}
        {tab === 'chat' && (
          <ChatTab
            key={chatAgent ?? ''}
            agents={list.agents}
            agent={chatAgent}
            onPick={setChatAgent}
            onError={fail}
            onSpend={() => void refresh()}
            onShowProposals={() => setTab('proposals')}
            budgetLeft={spend.todayTokens === null ? null : spend.todayBudget - spend.todayTokens}
          />
        )}
        {tab === 'proposals' && <ProposalsTab onError={fail} onChanged={() => void refresh()} />}
      </section>
    </div>
  );
}
