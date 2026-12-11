// Test helper (not a test file): a real local Netlify Blobs server, as in knowledge example 01.
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { casFromStore } from '../../../netlify/functions/_lib/blobs.ts';
import type { CasStore } from '../../../netlify/functions/_lib/blobs.ts';

export interface LocalBlobs {
  /** A compare-and-set view of the named store, strongly consistent. */
  cas(name: string): CasStore;
  stop(): Promise<void>;
}

export async function startLocalBlobs(): Promise<LocalBlobs> {
  const dir = mkdtempSync(join(tmpdir(), 'mise-blobs-'));
  const token = 'local-test-token';
  const server = new BlobsServer({ directory: dir, token });
  const { port } = await server.start();
  const url = `http://localhost:${port}`;
  return {
    cas: (name) =>
      casFromStore(
        getStore({ name, siteID: 'local-site', token, apiURL: url, edgeURL: url, uncachedEdgeURL: url, consistency: 'strong' }),
      ),
    async stop() {
      await server.stop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A store that fails every call, to prove the fail-closed paths. */
export const brokenStore: CasStore = {
  read: () => Promise.reject(new Error('blobs down')),
  write: () => Promise.reject(new Error('blobs down')),
};
