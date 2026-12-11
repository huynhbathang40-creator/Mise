import type { ReactNode } from 'react';
import { SqlBlock } from './SqlBlock.tsx';

export interface IssueCardProps {
  title: string;
  status: string;
  /** "3 of 16 affected" */
  affected: string;
  example?: string;
  /** "-6.7 points" */
  penalty?: string;
  /** Learn mode: the four short parts expanded, otherwise behind a disclosure. */
  learn: { whyLabel: string; open: boolean; parts: readonly { label: string; text: string }[] };
  sql?: { label: string; hint: string; code: string; copyLabel: string; copiedLabel: string };
  /** Colour band of the left edge (never the only signal: the status badge carries the words). */
  band?: 'green' | 'amber' | 'red';
  children?: ReactNode;
}

/** An issue: heading + list of facts, with "Why it matters" and "Show your work" disclosures. */
export function IssueCard({
  title,
  status,
  affected,
  example,
  penalty,
  learn,
  sql,
  band,
  children,
}: IssueCardProps) {
  return (
    <li className="card issue-card" data-band={band}>
      <h3>{title}</h3>
      <p className="issue-status">
        <span className="badge" aria-hidden="false">
          <span aria-hidden="true">● </span>
          {status}
        </span>
      </p>
      <ul className="issue-facts">
        <li>{affected}</li>
        {example && <li translate="no">{example}</li>}
        {penalty && <li>{penalty}</li>}
      </ul>
      {children}
      <details className="issue-more" open={learn.open} key={String(learn.open)}>
        <summary>{learn.whyLabel}</summary>
        <dl>
          {learn.parts.map((p) => (
            <div key={p.label}>
              <dt>{p.label}</dt>
              <dd>{p.text}</dd>
            </div>
          ))}
        </dl>
      </details>
      {sql && (
        <details className="issue-more">
          <summary>{sql.label}</summary>
          <SqlBlock
            code={sql.code}
            hint={sql.hint}
            copyLabel={sql.copyLabel}
            copiedLabel={sql.copiedLabel}
          />
        </details>
      )}
    </li>
  );
}
