// Blobs stores used by the Agent Console (docs/08 §3, AC1.2, AC1.3, AC1.7). Owner: agent-console-engineer.
// Every read is strong; every write is `onlyIfNew` or `onlyIfMatch` (the CasStore of _lib/blobs.ts), plus `list`.
//   proposals  <id>                       the proposal record (src/contracts/proposal.ts)
//   chats      <sessionId>                server-held conversation (the browser never sends history)
//   jobs       <id>, <id>/events/<n>, <id>/checkpoint, active (the one-active-job lock)
//   usage      agents/<UTC date>/<time>-<rand>   per-call counts only (never text)
// Store names have no `/` or `:` (docs/07).
import { getStore } from '@netlify/blobs';
import type { Store } from '@netlify/blobs';
import { casFromStore } from './blobs.ts';
import type { CasStore } from './blobs.ts';

export interface ConsoleStore extends CasStore {
  /** Keys under a prefix (strong). */
  list(prefix: string): Promise<string[]>;
}

export function consoleStoreFrom(store: Store): ConsoleStore {
  const cas = casFromStore(store);
  return {
    read: cas.read,
    write: cas.write,
    async list(prefix) {
      const { blobs } = await store.list({ prefix });
      return blobs.map((b) => b.key);
    },
  };
}

export type ConsoleStoreName = 'proposals' | 'chats' | 'jobs' | 'usage' | 'ratelimit' | 'budget';

export type ConsoleStores = Record<ConsoleStoreName, ConsoleStore>;

/** Production stores (inside a Function, Netlify fills in the site id and token). Created lazily per request. */
export function productionStores(): ConsoleStores {
  const make = (name: string) => consoleStoreFrom(getStore({ name, consistency: 'strong' }));
  return {
    proposals: make('proposals'),
    chats: make('chats'),
    jobs: make('jobs'),
    usage: make('usage'),
    ratelimit: make('ratelimit'),
    budget: make('budget'),
  };
}
