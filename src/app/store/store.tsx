// React binding for the session store: context + useSyncExternalStore. `StoreProvider` makes the real store (engine worker +
// IndexedDB) unless a test passes its own.
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { engine, restartEngine } from '../engine-client.ts';
import { idbPersistence } from './idb.ts';
import {
  createSessionStore,
  type SessionActions,
  type SessionState,
  type SessionStore,
} from './session.ts';

const StoreContext = createContext<SessionStore | null>(null);

export function StoreProvider({ store, children }: { store?: SessionStore; children: ReactNode }) {
  const value = useMemo(
    () =>
      store ??
      createSessionStore({ engine, persistence: idbPersistence(), restart: restartEngine }),
    [store],
  );
  useEffect(() => {
    void value.actions.restore();
  }, [value]);
  return <StoreContext value={value}>{children}</StoreContext>;
}

function useStoreInstance(): SessionStore {
  const s = useContext(StoreContext);
  if (!s) throw new Error('StoreProvider is missing');
  return s;
}

export function useSession(): SessionState {
  const s = useStoreInstance();
  return useSyncExternalStore(s.subscribe, s.getState, s.getState);
}

export const useActions = (): SessionActions => useStoreInstance().actions;
export const useLimits = () => useStoreInstance().limits();
