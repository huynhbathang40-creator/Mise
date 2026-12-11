// /api/agents/jobs (sync) and the job-background runner (docs/08 §3, §3.1 run token, AC1.2). Owner: agent-console-engineer.
//   POST /api/agents/jobs                 create (one active job at a time), start job-background with {jobId, runToken}
//   GET  /api/agents/jobs/:id?after=<n>   poll (JobView allow list: never runTokenHash, never the conversation)
//   POST /api/agents/jobs/:id/cancel      set cancel; the loop checks it before every model call
// job-background trusts nothing in its body but {jobId, runToken}; agent, task, model, sub and limits come only from
// the Blobs record written here after the full login check. Store `jobs`: <id>, <id>/events/<n>, <id>/checkpoint, active.
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Anthropic } from '../anthropic.ts';
import { requireOwner } from '../auth.ts';
import {
  JOB_EVENTS_PAGE,
  JOB_PROPOSALS_MAX,
  emptyBodySchema,
  jobBackgroundBodySchema,
  jobCreateRequestSchema,
  jobIdSchema,
  jobViewSchema,
} from '../../../../src/contracts/proposal.ts';
import type { JobStatus } from '../../../../src/contracts/proposal.ts';
import { resolveModelId } from '../agents.ts';
import type { ConsoleDeps } from '../console.ts';
import { looksLikeData, newId, newRunToken, routeLimit, routeParts } from '../console.ts';
import { errorResponse, json, methodNotAllowed, readJsonBody } from '../http.ts';
import { getMainSha } from '../github.ts';
import { runToolLoop } from '../tools.ts';
import type { LoopStop } from '../tools.ts';

export const PREFIX = '/api/agents/jobs';
export const JOB_MAX_TURNS = 40;
export const JOB_MAX_COUNTED_TOKENS = 120_000;
export const JOB_MAX_INVOCATIONS = 4;
export const JOB_MAX_TOKENS_PER_CALL = 16_000;
const QUEUE_MS = 2 * 60 * 1000;
const LEASE_MS = 15 * 60 * 1000;
const RUN_MS = 13 * 60 * 1000;
const TERMINAL: ReadonlySet<JobStatus> = new Set(['done', 'failed', 'cancelled', 'budget_exhausted', 'cap_reached', 'refused']);

export interface JobRecord {
  id: string;
  agent: string;
  modelId: string;
  promptSha: string;
  task: string;
  sub: string;
  status: JobStatus;
  createdAt: string;
  runTokenHash: string;
  queuedUntil: number;
  leaseUntil: number | null;
  invocations: number;
  turns: number;
  tokens: number;
  proposals: string[];
  cancel: boolean;
  eventCount: number;
  error: string | null;
  seed: Anthropic.MessageParam[];
}

const hashToken = (t: string) => createHash('sha256').update(t).digest();
const hashHex = (t: string) => hashToken(t).toString('hex');

function isJob(v: unknown): v is JobRecord {
  const j = v as Partial<JobRecord> | null;
  return typeof j === 'object' && j !== null && typeof j.id === 'string' && typeof j.status === 'string' && typeof j.runTokenHash === 'string';
}

async function readJob(deps: ConsoleDeps, id: string): Promise<{ job: JobRecord; etag: string } | null> {
  const hit = await deps.stores.jobs.read(id);
  return hit && isJob(hit.value) ? { job: hit.value, etag: hit.etag } : null;
}

/** CAS update with a few retries (the runner and a cancel may race). */
async function patchJob(deps: ConsoleDeps, id: string, change: (j: JobRecord) => JobRecord | null): Promise<JobRecord | null> {
  for (let i = 0; i < 5; i++) {
    const cur = await readJob(deps, id);
    if (!cur) return null;
    const next = change(cur.job);
    if (next === null) return cur.job;
    if (await deps.stores.jobs.write(id, next, { onlyIfMatch: cur.etag })) return next;
  }
  return null;
}

function jobView(job: JobRecord, events: unknown[]): unknown {
  return jobViewSchema.parse({
    id: job.id,
    agent: job.agent,
    status: job.status,
    createdAt: job.createdAt,
    turns: job.turns,
    tokens: job.tokens,
    proposals: job.proposals.slice(0, JOB_PROPOSALS_MAX),
    events,
    cancelRequested: job.cancel,
    error: job.error,
  });
}

/** Release the one-active-job lock if it still names this job. */
async function releaseLock(deps: ConsoleDeps, jobId: string): Promise<void> {
  try {
    const hit = await deps.stores.jobs.read('active');
    if (hit && (hit.value as { jobId?: unknown }).jobId === jobId) {
      await deps.stores.jobs.write('active', { jobId: null }, { onlyIfMatch: hit.etag });
    }
  } catch {
    /* a stale lock is released by the next create once the job is terminal or its lease expired */
  }
}

/** Take the lock: free, or naming a job that is terminal / whose queue window or lease has expired. */
async function takeLock(deps: ConsoleDeps, jobId: string, now: number): Promise<boolean> {
  const hit = await deps.stores.jobs.read('active');
  if (hit === null) return deps.stores.jobs.write('active', { jobId }, { onlyIfNew: true });
  const holder = (hit.value as { jobId?: unknown }).jobId;
  if (typeof holder === 'string') {
    const j = await readJob(deps, holder);
    const free =
      !j ||
      TERMINAL.has(j.job.status) ||
      (j.job.status === 'queued' && j.job.queuedUntil < now) ||
      (j.job.status === 'running' && (j.job.leaseUntil ?? 0) < now);
    if (!free) return false;
  }
  return deps.stores.jobs.write('active', { jobId }, { onlyIfMatch: hit.etag });
}

export async function handleJobs(req: Request, deps: ConsoleDeps): Promise<Response> {
  const parts = routeParts(req, PREFIX);
  if (parts === null || parts.length > 2) return errorResponse(404, 'not_found');
  const [id, action] = parts;
  const kind = id === undefined ? 'create' : action === undefined ? 'poll' : action === 'cancel' ? 'cancel' : null;
  if (kind === null) return errorResponse(404, 'not_found');
  const method = kind === 'poll' ? 'GET' : 'POST';
  if (req.method !== method) return methodNotAllowed([method]);

  const owner = await requireOwner(req, `jobs-${kind}`, { stateChanging: kind !== 'poll' });
  if (owner instanceof Response) return owner;
  const limited =
    kind === 'create'
      ? await routeLimit(deps, 'agents-jobs', owner.sub, 10, 3600, true)
      : await routeLimit(deps, 'agents-poll', owner.sub, 60, 60);
  if (limited) return limited;

  try {
    if (kind === 'create') return await createJob(req, deps, owner.sub);
    if (!jobIdSchema.safeParse(id).success) return errorResponse(404, 'not_found');
    const jobId = id as string;
    if (kind === 'cancel') {
      const body = await readJsonBody(req, emptyBodySchema, 256);
      if (!body.ok) return body.response;
      const job = await patchJob(deps, jobId, (j) => (TERMINAL.has(j.status) || j.cancel ? null : { ...j, cancel: true }));
      return job ? json(200, { cancelRequested: true }) : errorResponse(404, 'not_found');
    }
    const cur = await readJob(deps, jobId);
    if (!cur) return errorResponse(404, 'not_found');
    const afterRaw = new URL(req.url).searchParams.get('after');
    const after = afterRaw !== null && /^\d{1,6}$/.test(afterRaw) ? Number(afterRaw) : -1;
    const events: unknown[] = [];
    for (let n = after + 1; n < cur.job.eventCount && events.length < JOB_EVENTS_PAGE; n++) {
      const e = await deps.stores.jobs.read(`${jobId}/events/${n}`);
      if (e) events.push(e.value);
    }
    return json(200, jobView(cur.job, events));
  } catch {
    return errorResponse(503, 'unavailable');
  }
}

async function createJob(req: Request, deps: ConsoleDeps, sub: string): Promise<Response> {
  const body = await readJsonBody(req, jobCreateRequestSchema, 16 * 1024);
  if (!body.ok) return body.response;
  const agent = deps.agents.get(body.data.agent);
  if (!agent) return errorResponse(400, 'unknown_agent');
  if (looksLikeData(body.data.task)) return errorResponse(422, 'looks_like_data');
  if (!deps.startBackground) return errorResponse(503, 'console_not_configured');
  try {
    deps.anthropic();
    deps.github();
  } catch {
    return errorResponse(503, 'console_not_configured');
  }

  let seed: Anthropic.MessageParam[] = [];
  if (body.data.sessionId !== null) {
    const chat = await deps.stores.chats.read(body.data.sessionId);
    const value = chat?.value as { agent?: unknown; messages?: unknown } | undefined;
    if (!chat || value?.agent !== agent.name || !Array.isArray(value.messages)) return errorResponse(404, 'session_not_found');
    seed = value.messages as Anthropic.MessageParam[];
  }

  const now = deps.now();
  const jobId = newId();
  if (!(await takeLock(deps, jobId, now.getTime()))) return errorResponse(409, 'job_already_running');
  const runToken = newRunToken();
  const job: JobRecord = {
    id: jobId,
    agent: agent.name,
    modelId: resolveModelId(agent.modelAlias),
    promptSha: deps.agents.systemSha(agent),
    task: body.data.task,
    sub,
    status: 'queued',
    createdAt: now.toISOString(),
    runTokenHash: hashHex(runToken),
    queuedUntil: now.getTime() + QUEUE_MS,
    leaseUntil: null,
    invocations: 0,
    turns: 0,
    tokens: 0,
    proposals: [],
    cancel: false,
    eventCount: 0,
    error: null,
    seed,
  };
  if (!(await deps.stores.jobs.write(jobId, job, { onlyIfNew: true }))) {
    await releaseLock(deps, jobId);
    return errorResponse(409, 'conflict');
  }
  const started = await deps.startBackground({ jobId, runToken }).catch(() => false);
  if (!started) {
    await patchJob(deps, jobId, (j) => ({ ...j, status: 'failed', error: 'start_failed' }));
    await releaseLock(deps, jobId);
    return errorResponse(503, 'start_failed');
  }
  return json(202, { jobId });
}

/** Production starter: our own site only (env URL, never the request host), no redirects, 5 s timeout (§3.1 rule 6). */
export function backgroundStarter(siteUrl: string | undefined): ((body: { jobId: string; runToken: string }) => Promise<boolean>) | undefined {
  if (!siteUrl || !/^https?:\/\/[^/]+$/.test(siteUrl.replace(/\/+$/, ''))) return undefined;
  const target = `${siteUrl.replace(/\/+$/, '')}/.netlify/functions/job-background`;
  return async (body) => {
    try {
      const res = await fetch(target, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
      });
      return res.status === 202;
    } catch {
      return false;
    }
  };
}

const STOP_STATUS: Partial<Record<LoopStop, JobStatus>> = {
  end_turn: 'done',
  max_tokens: 'done',
  refusal: 'refused',
  budget_exhausted: 'budget_exhausted',
  cancelled: 'cancelled',
  cap_reached: 'cap_reached',
};

/**
 * The background runner (docs/08 §3.1). Answers nothing useful to the caller (Netlify returns 202 regardless): any
 * mismatch stops at once, spends nothing and changes nothing.
 */
export async function runJob(req: Request, deps: ConsoleDeps): Promise<void> {
  const reject = (why: string) => console.log(JSON.stringify({ event: 'job_auth_rejected', why }));
  if (req.method !== 'POST') return reject('method');
  const body = await readJsonBody(req, jobBackgroundBodySchema, 1024);
  if (!body.ok) return reject('body');
  const { jobId, runToken } = body.data;

  const cur = await readJob(deps, jobId).catch(() => null);
  if (!cur) return reject('unknown_job');
  const expected = Buffer.from(cur.job.runTokenHash, 'hex');
  const given = hashToken(runToken);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return reject('token');
  const now = deps.now().getTime();
  const fresh = cur.job.status === 'queued' && now < cur.job.queuedUntil;
  const retry = cur.job.status === 'running' && (cur.job.leaseUntil ?? Infinity) < now;
  if (!fresh && !retry) return reject('state');
  if (cur.job.invocations >= JOB_MAX_INVOCATIONS) {
    await patchJob(deps, jobId, (j) => ({ ...j, status: 'cap_reached' }));
    await releaseLock(deps, jobId);
    return;
  }
  const claimed: JobRecord = { ...cur.job, status: 'running', leaseUntil: now + LEASE_MS, invocations: cur.job.invocations + 1 };
  if (!(await deps.stores.jobs.write(jobId, claimed, { onlyIfMatch: cur.etag }))) return reject('race');

  const job = claimed;
  const agent = deps.agents.get(job.agent);
  const finish = async (status: JobStatus, error: string | null) => {
    await flush();
    await patchJob(deps, jobId, (j) => ({ ...j, status, error, leaseUntil: null }));
    await releaseLock(deps, jobId);
  };

  // Events are queued by the sync emitter and written with onlyIfNew at each checkpoint.
  const queue: Array<{ kind: 'text' | 'tool' | 'proposal' | 'status'; text: string }> = [];
  let textBuf = '';
  const flush = async () => {
    if (textBuf.trim() !== '') queue.push({ kind: 'text', text: textBuf.slice(0, 4000) });
    textBuf = '';
    if (queue.length === 0) return;
    const items = queue.splice(0);
    await patchJob(deps, jobId, (j) => ({ ...j, eventCount: j.eventCount + items.length })).then(async (j) => {
      if (!j) return;
      const base = j.eventCount - items.length;
      for (let i = 0; i < items.length; i++) {
        await deps.stores.jobs.write(
          `${jobId}/events/${base + i}`,
          { n: base + i, at: deps.now().toISOString(), ...(items[i] as object) },
          { onlyIfNew: true },
        );
      }
    });
  };

  if (!agent || deps.agents.systemSha(agent) !== job.promptSha || resolveModelId(agent.modelAlias) !== job.modelId) {
    return finish('failed', 'agent_changed');
  }

  let messages: Anthropic.MessageParam[];
  const cp = await deps.stores.jobs.read(`${jobId}/checkpoint`);
  const saved = (cp?.value as { messages?: unknown } | undefined)?.messages;
  messages = Array.isArray(saved) ? (saved as Anthropic.MessageParam[]) : [...job.seed, { role: 'user', content: job.task }];

  let baseSha: string;
  try {
    baseSha = await getMainSha(deps.github());
  } catch {
    return finish('failed', 'github_unavailable');
  }

  let turns = job.turns;
  let tokens = job.tokens;
  const result = await runToolLoop(messages, {
    deps,
    agents: deps.agents,
    agent,
    modelId: job.modelId,
    sub: job.sub,
    baseSha,
    source: { kind: 'job', id: jobId },
    limits: {
      maxCalls: Math.max(0, JOB_MAX_TURNS - job.turns),
      maxTokensPerCall: JOB_MAX_TOKENS_PER_CALL,
      effort: 'high',
      deadline: now + RUN_MS,
      maxCountedTokens: Math.max(0, JOB_MAX_COUNTED_TOKENS - job.tokens),
    },
    emit: (ev) => {
      if (ev.event === 'text') textBuf += ev.data.delta;
      else if (ev.event === 'tool') queue.push({ kind: 'tool', text: `${ev.data.name} ${ev.data.target}`.slice(0, 4000) });
      else if (ev.event === 'proposal') queue.push({ kind: 'proposal', text: ev.data.id });
    },
    shouldCancel: async () => (await readJob(deps, jobId))?.job.cancel === true,
    onCounted: (n) => {
      tokens += n;
      turns += 1;
    },
    checkpoint: async (_phase, msgs) => {
      for (let i = 0; i < 5; i++) {
        const hit = await deps.stores.jobs.read(`${jobId}/checkpoint`);
        const ok = await deps.stores.jobs.write(`${jobId}/checkpoint`, { messages: msgs }, hit ? { onlyIfMatch: hit.etag } : { onlyIfNew: true });
        if (ok) break;
      }
      await flush();
      await patchJob(deps, jobId, (j) => ({ ...j, turns, tokens }));
    },
  });
  messages = result.messages;
  await patchJob(deps, jobId, (j) => ({ ...j, turns, tokens, proposals: [...new Set([...j.proposals, ...result.proposals])] }));

  // Near 13 minutes: save, rotate the run token and continue in a new invocation (up to 4 in a chain).
  if (result.stop === 'deadline' && job.invocations < JOB_MAX_INVOCATIONS && deps.startBackground) {
    await flush();
    const next = newRunToken();
    const rotated = await patchJob(deps, jobId, (j) =>
      j.cancel ? null : { ...j, status: 'queued', runTokenHash: hashHex(next), queuedUntil: deps.now().getTime() + QUEUE_MS, leaseUntil: null },
    );
    if (rotated && rotated.status === 'queued' && (await deps.startBackground({ jobId, runToken: next }).catch(() => false))) return;
    return finish('failed', 'continue_failed');
  }
  const status = STOP_STATUS[result.stop] ?? (result.stop === 'deadline' ? 'cap_reached' : 'failed');
  return finish(status, status === 'failed' ? result.stop : null);
}
