// Netlify Blobs (docs.netlify.com/build/data-and-storage/netlify-blobs, retrieved 2026-12-10)
// against the official local BlobsServer: the Agent Console job record pattern.
// - create a job once with setJSON(..., { onlyIfNew: true })
// - update it with optimistic concurrency: getWithMetadata -> etag -> setJSON(..., { onlyIfMatch })
// - a stale writer gets { modified: false } instead of silently overwriting
// - read with consistency: 'strong' (default is eventual: updates reach every edge within 60 s)
// Run: (cd knowledge && node_modules/.bin/tsx netlify-engineer/examples/01-job-store-with-etags.mts)
import { getStore } from '@netlify/blobs';
import { BlobsServer } from '@netlify/blobs/server';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Job = { id: string; agent: string; status: 'queued' | 'running' | 'done' | 'failed'; step: number; log: string[] };

const dir = mkdtempSync(join(tmpdir(), 'blobs-'));
const token = 'local-test-token';
const server = new BlobsServer({ directory: dir, token });
const { port } = await server.start();
const opts = { siteID: 'local-site', token, apiURL: `http://localhost:${port}`, edgeURL: `http://localhost:${port}`, uncachedEdgeURL: `http://localhost:${port}`, consistency: 'strong' as const };
const jobs = getStore({ name: 'agent-jobs', ...opts });

// Gotcha found by running this: every set/setJSON REPLACES the metadata. An update that omits
// `metadata` wipes it, so carry it forward from the version you read.
async function update(id: string, change: (j: Job) => Job, read: { data: unknown; etag?: string; metadata: Record<string, unknown> }) {
  return jobs.setJSON(id, change(read.data as Job), { onlyIfMatch: read.etag, metadata: read.metadata });
}

const out: Record<string, unknown> = {};
try {
  const id = 'job_01';
  const job: Job = { id, agent: 'bi-expert', status: 'queued', step: 0, log: [] };
  out.create = (await jobs.setJSON(id, job, { onlyIfNew: true, metadata: { agent: job.agent } })).modified;
  out.createAgain = (await jobs.setJSON(id, job, { onlyIfNew: true })).modified; // must not clobber

  // two writers read the same version
  const a = await jobs.getWithMetadata(id, { type: 'json' });
  const b = await jobs.getWithMetadata(id, { type: 'json' });
  out.writerA = (await update(id, (j) => ({ ...j, status: 'running', step: 1, log: [...j.log, 'started'] }), a!)).modified;
  out.writerBStale = (await update(id, (j) => ({ ...j, status: 'failed' }), b!)).modified;

  const final = await jobs.getWithMetadata(id, { type: 'json', consistency: 'strong' });
  out.final = final?.data;
  out.metadata = final?.metadata;
  out.listed = (await jobs.list()).blobs.map((x) => x.key);
} finally {
  await server.stop();
  rmSync(dir, { recursive: true, force: true });
}
const f = out.final as Job;
out.pass = out.create === true && out.createAgain === false && out.writerA === true && out.writerBStale === false
  && f.status === 'running' && f.step === 1 && (out.metadata as any).agent === 'bi-expert'
  && JSON.stringify(out.listed) === '["job_01"]';
console.log(JSON.stringify(out, null, 2));
if (!out.pass) process.exit(1);
