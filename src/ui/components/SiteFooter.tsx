import type { LinkComponent, NavItem } from './SiteHeader.tsx';

export function SiteFooter(p: {
  label: string;
  items: readonly NavItem[];
  Link: LinkComponent;
  note: string;
}) {
  return (
    <footer className="site-footer" aria-label={p.label}>
      <ul>
        {p.items.map((i) => (
          <li key={i.to}>
            <p.Link to={i.to}>{i.label}</p.Link>
          </li>
        ))}
      </ul>
      <p className="text-footnote text-secondary">{p.note}</p>
    </footer>
  );
}
