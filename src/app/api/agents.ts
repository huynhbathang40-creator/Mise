// Browser client for the Agent Console Functions (`/api/agents/*`, docs/08 AC1.8). Owner: agent-console-engineer.
// The only console code that calls fetch (ADR 0001). Same-origin `/api/agents/...` paths only. Every request carries
// `Authorization: Bearer <access token>` from Tam's auth wrapper (never a cookie); the browser adds `Origin` itself.
// The server decides every role on every request; nothing here is an authorization input.
// This token goes to /api/agents/* only, never to /api/insights or /api/worldbank (D19).
import { getAccessToken } from './auth.ts';
import type {
  ApproveRequest,
  ChatStreamEvent,
  JobView,
  ListResponse,
  ProposalStatus,
  ProposalSummary,
  ProposalView,
} from '../../contracts/proposal.ts';
import { chatStreamEventSchema } from '../../contracts/proposal.ts';

export type ConsoleError =
  | { kind: 'signed-out' } // no token in this browser
  | { kind: 'unauthorized'; code: string } // 401: log in again
  | { kind: 'forbidden' } // 403: not available for this account
  | { kind: 'unavailable'; code: string } // 503 / network: "couldn't check", never "denied"
  | { kind: 'rejected'; status: number; code: string }; // other 4xx with a code

export type ConsoleResult<T> = { ok: true; data: T } | { ok: false; error: ConsoleError };

async function errorFrom(res: Response): Promise<ConsoleError> {
  let code = 'error';
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string' && /^[a-z0-9_]{1,64}$/.test(body.error)) code = body.error;
  } catch {
    /* no JSON body */
  }
  if (res.status === 401) return { kind: 'unauthorized', code };
  if (res.status === 403) return { kind: 'forbidden' };
  if (res.status >= 500) return { kind: 'unavailable', code };
  return { kind: 'rejected', status: res.status, code };
}

async function send(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal },
): Promise<Response | ConsoleError> {
  const token = await getAccessToken();
  if (token === null) return { kind: 'signed-out' };
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    accept: 'application/json',
  };
  if (init.method === 'POST') headers['content-type'] = 'application/json';
  try {
    return await fetch(path, {
      method: init.method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: init.signal,
    });
  } catch {
    return { kind: 'unavailable', code: 'network' };
  }
}

async function call<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
): Promise<ConsoleResult<T>> {
  const res = await send(path, init);
  if (!(res instanceof Response)) return { ok: false, error: res };
  if (!res.ok) return { ok: false, error: await errorFrom(res) };
  try {
    return { ok: true, data: (await res.json()) as T };
  } catch {
    return { ok: false, error: { kind: 'unavailable', code: 'bad_response' } };
  }
}

/** The list, and the UI's role probe (200 = owner, 403 = not available, 401 = log in again). */
export function listAgents(): Promise<ConsoleResult<ListResponse>> {
  return call<ListResponse>('/api/agents/list', { method: 'GET' });
}

export function listProposals(
  status?: ProposalStatus,
): Promise<ConsoleResult<{ proposals: ProposalSummary[] }>> {
  const q = status ? `?status=${encodeURIComponent(status)}` : '';
  return call(`/api/agents/proposals${q}`, { method: 'GET' });
}

export function getProposal(id: string): Promise<ConsoleResult<ProposalView>> {
  return call(`/api/agents/proposals/${encodeURIComponent(id)}`, { method: 'GET' });
}

export function rejectProposal(id: string): Promise<ConsoleResult<{ status: 'rejected' }>> {
  return call(`/api/agents/proposals/${encodeURIComponent(id)}/reject`, {
    method: 'POST',
    body: {},
  });
}

export function approveProposal(
  body: ApproveRequest,
): Promise<ConsoleResult<{ status: 'committed'; commitSha: string; rollback: string[] }>> {
  return call('/api/agents/approve', { method: 'POST', body });
}

export function createJob(body: {
  agent: string;
  task: string;
  sessionId: string | null;
}): Promise<ConsoleResult<{ jobId: string }>> {
  return call('/api/agents/jobs', { method: 'POST', body });
}

export function pollJob(id: string, after: number): Promise<ConsoleResult<JobView>> {
  return call(`/api/agents/jobs/${encodeURIComponent(id)}?after=${after}`, { method: 'GET' });
}

export function cancelJob(id: string): Promise<ConsoleResult<{ cancelRequested: boolean }>> {
  return call(`/api/agents/jobs/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: {} });
}

/** Parse `text/event-stream` chunks into events. Exported for tests. */
export function parseSse(buffer: string): { events: ChatStreamEvent[]; rest: string } {
  const events: ChatStreamEvent[] = [];
  const blocks = buffer.split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let name = '';
    let data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event: ')) name = line.slice(7);
      else if (line.startsWith('data: ')) data += line.slice(6);
    }
    if (!name) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      continue; // skip a malformed event
    }
    // Validate against the contract (caps included); an unknown or oversized event is dropped, never rendered.
    const ev = chatStreamEventSchema.safeParse({ event: name, data: raw });
    if (ev.success) events.push(ev.data);
  }
  return { events, rest };
}

/**
 * One chat turn. Streams events to `onEvent`; resolves when the stream ends. The conversation lives on the server,
 * so the body is only the agent, the session id, the turn the UI expects and the new text.
 */
export async function chatTurn(
  body: { agent: string; sessionId: string | null; expectedTurn: number; text: string },
  onEvent: (ev: ChatStreamEvent) => void,
  signal?: AbortSignal,
): Promise<ConsoleResult<null>> {
  const res = await send('/api/agents/chat', {
    method: 'POST',
    body,
    ...(signal ? { signal } : {}),
  });
  if (!(res instanceof Response)) return { ok: false, error: res };
  if (!res.ok) return { ok: false, error: await errorFrom(res) };
  if (!res.body) return { ok: false, error: { kind: 'unavailable', code: 'no_stream' } };
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += value;
      const parsed = parseSse(buf);
      buf = parsed.rest;
      parsed.events.forEach(onEvent);
    }
  } catch {
    if (signal?.aborted) return { ok: true, data: null };
    return { ok: false, error: { kind: 'unavailable', code: 'stream_broken' } };
  }
  return { ok: true, data: null };
}
