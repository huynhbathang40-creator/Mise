// Compare-and-set view of a Netlify Blobs store (docs/07 "Cost and abuse controls", knowledge example 01).
// Owner: netlify-engineer. Reads are strong; writes are `onlyIfNew` / `onlyIfMatch`, so a stale writer gets `false`.
// Store names cannot contain `/` or `:` (docs/07), so `budget/insights/<date>` is store `budget`, key `insights/<date>`.
import { getStore } from '@netlify/blobs';
import type { Store } from '@netlify/blobs';

export interface CasStore {
  /** Strong read. `null` when the key does not exist. */
  read(key: string): Promise<{ value: unknown; etag: string } | null>;
  /** `true` when written; `false` when another writer won (key exists / etag changed). Throws on a store error. */
  write(key: string, value: unknown, when: { onlyIfNew: true } | { onlyIfMatch: string }): Promise<boolean>;
}

/** Wrap a Blobs `Store` (real, or one pointed at the local `BlobsServer` in tests). */
export function casFromStore(store: Store): CasStore {
  return {
    async read(key) {
      const hit = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
      if (hit === null) return null;
      if (typeof hit.etag !== 'string' || hit.etag === '') throw new Error('blob has no etag'); // callers fail closed
      return { value: hit.data, etag: hit.etag };
    },
    async write(key, value, when) {
      const res = await store.setJSON(key, value, when);
      return res.modified;
    },
  };
}

/** The production store: inside a Function, site id and token are filled in by Netlify. */
export function strongStore(name: string): CasStore {
  return casFromStore(getStore({ name, consistency: 'strong' }));
}
