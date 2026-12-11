import type { ReactNode } from 'react';

export interface StateCardProps {
  title: string;
  body?: string;
  children?: ReactNode;
  /** `error` states announce themselves. */
  tone?: 'empty' | 'error';
}

/** Empty and error states: one heading (the route's h1), one sentence, one button. */
export function EmptyState({ title, body, children, tone = 'empty' }: StateCardProps) {
  return (
    <section
      className="card state-card"
      aria-labelledby="page-title"
      role={tone === 'error' ? 'alert' : undefined}
    >
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {title}
      </h1>
      {body && <p className="text-secondary">{body}</p>}
      {children}
    </section>
  );
}
