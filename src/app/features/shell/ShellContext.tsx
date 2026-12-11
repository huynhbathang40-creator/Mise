import { createContext, useContext } from 'react';
import type { LinkComponent } from '../../../ui/components/SiteHeader.tsx';

export interface ShellActions {
  openSend(): void;
  openSettings(): void;
  openRecipe(): void;
  /** Client-side navigation (react-router stays inside router.tsx). */
  navigate(to: string): void;
  Link: LinkComponent;
}

const PlainLink: LinkComponent = ({ to, className, children }) => (
  <a href={to} className={className}>
    {children}
  </a>
);

/** Lets screens open the shell-level sheets and move between routes without importing the router. */
export const ShellContext = createContext<ShellActions>({
  openSend: () => undefined,
  openSettings: () => undefined,
  openRecipe: () => undefined,
  navigate: (to) => window.location.assign(to),
  Link: PlainLink,
});
export const useShell = (): ShellActions => useContext(ShellContext);
