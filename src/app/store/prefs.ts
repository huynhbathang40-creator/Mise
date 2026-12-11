// Small UI preferences kept on this device: Learn mode and the dismissed install hint. (The AI switch lives with the
// insights feature, `features/insights/aiSetting.ts`.) Plain localStorage: it holds no file data.
import { useSyncExternalStore } from 'react';

const listeners = new Set<() => void>();
const memory = new Map<string, string>();

function read(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? memory.get(key) ?? null;
  } catch {
    return memory.get(key) ?? null;
  }
}
function write(key: string, value: string): void {
  memory.set(key, value);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice lasts until the page closes */
  }
  listeners.forEach((l) => l());
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

export function useFlag(key: string, fallback = false): [boolean, (on: boolean) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  return [value === null ? fallback : value === 'on', (on) => write(key, on ? 'on' : 'off')];
}

export const LEARN_KEY = 'mise.learn';
export const INSTALL_HIDDEN_KEY = 'mise.installHint';
export const useLearnMode = () => useFlag(LEARN_KEY, false);
