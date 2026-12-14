// Light/dark appearance. tokens.css follows prefers-color-scheme unless <html data-theme="light|dark"> forces a mode.
// The user's choice is kept per browser in localStorage (a light convenience; storage may be blocked, so every access
// is wrapped). No choice saved = follow the system.
import { useEffect, useState } from 'react';

export type Theme = 'light' | 'dark';
const KEY = 'mise.theme';

function systemTheme(): Theme {
  return typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function savedTheme(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

/** The mode on screen now: a forced data-theme wins, else the system setting. */
export function currentTheme(): Theme {
  const forced = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
  return forced === 'light' || forced === 'dark' ? forced : systemTheme();
}

/** Call once per entry point, before the first render, so a saved choice shows without a flash. */
export function applySavedTheme(): void {
  const saved = savedTheme();
  if (saved) document.documentElement.dataset.theme = saved;
}

export function setTheme(next: Theme): void {
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Storage blocked: the choice lasts for this page only.
  }
}

/** React hook: the current mode and a toggle. Follows system changes while no choice is saved. */
export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setState] = useState<Theme>(() => currentTheme());
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => setState(currentTheme());
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  const toggle = () => {
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setState(next);
  };
  return { theme, toggle };
}
