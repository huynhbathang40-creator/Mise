// Agent cards: name, model, personality, knowledge (docs/ux/03-screens.md §10). Owner: agent-console-engineer.
import type { AgentSummary } from '../../contracts/proposal.ts';
import { at } from './strings.ts';

export function AgentsTab({ agents, onChat }: { agents: AgentSummary[]; onChat: (name: string) => void }) {
  return (
    <ul className="agent-list" aria-label={at('agents.tab.agents')}>
      {agents.map((a) => (
        <li key={a.name} className="card">
          <h2>{a.name}</h2>
          <p>
            <span className="badge">{a.modelAlias}</span> <span className="text-caption">{a.modelId}</span>
          </p>
          <p>{a.personality}</p>
          <details>
            <summary>{at('agents.card.knowledge', { count: a.knowledge.length })}</summary>
            <ul>
              {a.knowledge.map((k) => (
                <li key={k.path}>
                  <code>{k.path}</code>
                  {k.title ? ` · ${k.title}` : ''}
                  {k.retrieved ? ` · ${at('agents.card.retrieved', { date: k.retrieved })}` : ''}
                </li>
              ))}
            </ul>
          </details>
          <button className="btn btn-primary" type="button" onClick={() => onChat(a.name)} aria-label={`${at('agents.card.chat')}: ${a.name}`}>
            {at('agents.card.chat')}
          </button>
        </li>
      ))}
    </ul>
  );
}
