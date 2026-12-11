// The AI on/off choice and the "hide column names" choice (docs/ux/03 "Toggle", D4). Saved on this device only, applied at
// once. AI defaults to on; the panel always shows what would be sent. No file or recipe data is stored here.
import { useSyncExternalStore } from 'react';

const AI_KEY = 'mise.ai';
const ALIAS_KEY = 'mise.alias';
const listeners = new Set<() => void>();

function read(key: string, fallback: boolean): boolean {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v === 'on';
  } catch {
    return fallback;
  }
}
function write(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    /* storage unavailable: the choice lasts until the page is closed */
    memory.set(key, on);
  }
  listeners.forEach((l) => l());
}
const memory = new Map<string, boolean>();
const get = (key: string, fallback: boolean) => memory.get(key) ?? read(key, fallback);
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export const getAiOn = () => get(AI_KEY, true);
export const setAiOn = (on: boolean) => write(AI_KEY, on);
export const getAlias = () => get(ALIAS_KEY, false);
export const setAlias = (on: boolean) => write(ALIAS_KEY, on);

export function useAiOn(): boolean {
  return useSyncExternalStore(subscribe, getAiOn, () => true);
}
export function useAlias(): boolean {
  return useSyncExternalStore(subscribe, getAlias, () => false);
}
