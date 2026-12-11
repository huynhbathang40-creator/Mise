// Light/dark and reduced-motion, read the way the tokens do: `<html data-theme>` forces a mode, else `prefers-color-scheme`.
import { useSyncExternalStore } from 'react';
import type { Appearance } from '../../../ui/tokens/index.ts';

function readAppearance(): Appearance {
  const forced = document.documentElement.dataset.theme;
  if (forced === 'light' || forced === 'dark') return forced;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function subscribeAppearance(cb: () => void): () => void {
  const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
  mq?.addEventListener('change', cb);
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    mq?.removeEventListener('change', cb);
    mo.disconnect();
  };
}

export const useAppearance = (): Appearance =>
  useSyncExternalStore(subscribeAppearance, readAppearance, () => 'light');

const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
function subscribeReduced(cb: () => void): () => void {
  const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
}
export const useReducedMotion = (): boolean =>
  useSyncExternalStore(subscribeReduced, reduced, () => false);
