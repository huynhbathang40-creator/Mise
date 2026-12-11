import type { ReactNode } from 'react';

/** Wave 0 stub body for a route; owners replace the route file, not this component. */
export function PagePlaceholder({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section className="card" aria-labelledby="page-title">
      <h1 id="page-title" tabIndex={-1} data-route-heading>
        {title}
      </h1>
      {children}
    </section>
  );
}
