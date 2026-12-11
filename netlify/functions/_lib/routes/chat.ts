// POST /api/agents/chat (streaming; docs/08 §2, AC1.2). Owner: agent-console-engineer.
// The conversation lives in Blobs (store `chats`), never in the browser: the request carries only the new text, so the
// browser can never inject an assistant turn, a forged tool_result or another system prompt (CN19).
import type { Anthropic } from '../anthropic.ts';
import { requireOwner } from '../auth.ts';
import { dailyLimit, estimateReserve, readSpentToday } from '../budget.ts';
import { chatTurnRequestSchema } from '../../../../src/contracts/proposal.ts';
import type { ChatStreamEvent } from '../../../../src/contracts/proposal.ts';
import type { ConsoleDeps } from '../console.ts';
import { looksLikeData, newId } from '../console.ts';
import { errorResponse, methodNotAllowed, readJsonBody, securityHeaders } from '../http.ts';
import { getMainSha } from '../github.ts';
import type { Gh } from '../github.ts';
import { resolveModelId } from '../agents.ts';
import { runToolLoop } from '../tools.ts';
import type { LoopStop } from '../tools.ts';

export const CHAT_BODY_MAX = 16 * 1024;
export const CHAT_MAX_CALLS = 6;
export const CHAT_MAX_TOKENS = 8000;
export const CHAT_SOFT_DEADLINE_MS = 45_000;
export const CHAT_HARD_DEADLINE_MS = 55_000;
const LOCK_MS = 70_000;
const HISTORY_MAX_BYTES = 600 * 1024;

export interface ChatSession {
  agent: string;
  modelId: string;
  promptSha: string;
  turn: number;
  messages: Anthropic.MessageParam[];
  lockUntil: number | null;
  createdBy: string;
}

function isSession(v: unknown): v is ChatSession {
  const s = v as Partial<ChatSession> | null;
  return (
    typeof s === 'object' &&
    s !== null &&
    typeof s.agent === 'string' &&
    typeof s.modelId === 'string' &&
    typeof s.promptSha === 'string' &&
    typeof s.turn === 'number' &&
    Array.isArray(s.messages)
  );
}

/** Stops after which the turn's history is kept. Anything else (refusal, limits, errors) commits nothing. */
const COMMIT_ON: ReadonlySet<LoopStop> = new Set(['end_turn', 'max_tokens']);

export async function handleChat(req: Request, deps: ConsoleDeps): Promise<Response> {
  if (req.method !== 'POST') return methodNotAllowed(['POST']);
  const owner = await requireOwner(req, 'chat', { stateChanging: true });
  if (owner instanceof Response) return owner;
  const body = await readJsonBody(req, chatTurnRequestSchema, CHAT_BODY_MAX);
  if (!body.ok) return body.response;
  const turnReq = body.data;

  const agent = deps.agents.get(turnReq.agent);
  if (!agent) return errorResponse(400, 'unknown_agent');
  if (looksLikeData(turnReq.text)) return errorResponse(422, 'looks_like_data');

  // Configuration before any reservation or model call (CN15: no key -> 503, the mock sees nothing).
  let gh: Gh;
  try {
    deps.anthropic();
    gh = deps.github();
  } catch {
    return errorResponse(503, 'console_not_configured');
  }

  const modelId = resolveModelId(agent.modelAlias);
  const promptSha = deps.agents.systemSha(agent);
  const store = deps.stores.chats;
  const now = deps.now();

  // Session: load or create, then claim it (one turn at a time: a double send or a second tab gets 409, CN22).
  let sessionId = turnReq.sessionId;
  let session: ChatSession;
  let etag: string;
  try {
    if (sessionId === null) {
      if (turnReq.expectedTurn !== 0) return errorResponse(409, 'turn_conflict');
      sessionId = newId();
      session = { agent: agent.name, modelId, promptSha, turn: 0, messages: [], lockUntil: now.getTime() + LOCK_MS, createdBy: owner.sub };
      if (!(await store.write(sessionId, session, { onlyIfNew: true }))) return errorResponse(409, 'turn_conflict');
    } else {
      const hit = await store.read(sessionId);
      if (hit === null || !isSession(hit.value)) return errorResponse(404, 'session_not_found');
      const current = hit.value;
      if (current.turn !== turnReq.expectedTurn) return errorResponse(409, 'turn_conflict');
      if (current.lockUntil !== null && current.lockUntil > now.getTime()) return errorResponse(409, 'turn_in_progress');
      if (current.agent !== agent.name || current.modelId !== modelId || current.promptSha !== promptSha) {
        return errorResponse(409, 'session_outdated');
      }
      if (Buffer.byteLength(JSON.stringify(current.messages), 'utf8') > HISTORY_MAX_BYTES) return errorResponse(409, 'session_too_long');
      session = { ...current, lockUntil: now.getTime() + LOCK_MS };
      if (!(await store.write(sessionId, session, { onlyIfMatch: hit.etag }))) return errorResponse(409, 'turn_conflict');
    }
    const claimed = await store.read(sessionId);
    if (claimed === null) return errorResponse(503, 'store_unavailable');
    etag = claimed.etag;
  } catch {
    return errorResponse(503, 'store_unavailable');
  }

  const release = async (next: ChatSession) => {
    try {
      await store.write(sessionId as string, next, { onlyIfMatch: etag });
    } catch {
      /* the lock expires on its own after LOCK_MS */
    }
  };

  // Daily budget, before the stream starts (429 instead of an error event).
  const history: Anthropic.MessageParam[] = [...session.messages, { role: 'user', content: turnReq.text }];
  const spent = await readSpentToday('agents', { store: deps.stores.budget, now });
  const firstEstimate = estimateReserve(Buffer.byteLength(JSON.stringify(history), 'utf8') + agent.prompt.length + agent.knowledgeText.length, CHAT_MAX_TOKENS);
  if (spent === null || spent + firstEstimate > dailyLimit('agents')) {
    await release({ ...session, lockUntil: null });
    return errorResponse(spent === null ? 503 : 429, spent === null ? 'budget_unavailable' : 'daily_budget_used');
  }

  let baseSha: string;
  try {
    baseSha = await getMainSha(gh);
  } catch {
    await release({ ...session, lockUntil: null });
    return errorResponse(503, 'github_unavailable');
  }

  const encoder = new TextEncoder();
  const startedAt = now.getTime();
  const sid = sessionId;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const emit = (ev: ChatStreamEvent) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`));
        } catch {
          open = false;
        }
      };
      emit({ event: 'meta', data: { sessionId: sid, turn: session.turn, modelId, promptSha } });
      let stop: LoopStop = 'model_error';
      try {
        const result = await runToolLoop(history, {
          deps,
          agents: deps.agents,
          agent,
          modelId,
          sub: owner.sub,
          baseSha,
          source: { kind: 'chat', id: sid },
          limits: {
            maxCalls: CHAT_MAX_CALLS,
            maxTokensPerCall: CHAT_MAX_TOKENS,
            effort: 'medium',
            deadline: startedAt + CHAT_SOFT_DEADLINE_MS,
            hardDeadline: startedAt + CHAT_HARD_DEADLINE_MS,
          },
          emit,
          signal: req.signal,
        });
        stop = result.stop;
        if (COMMIT_ON.has(stop)) {
          await release({ ...session, turn: session.turn + 1, messages: result.messages, lockUntil: null });
          emit({ event: 'done', data: { stopReason: stop, turn: session.turn + 1 } });
        } else {
          await release({ ...session, lockUntil: null });
          if (stop === 'refusal' || stop === 'continue_as_job' || stop === 'truncated') {
            emit({ event: 'done', data: { stopReason: stop, turn: session.turn } });
          } else {
            emit({ event: 'error', data: { code: stop } });
          }
        }
      } catch {
        await release({ ...session, lockUntil: null });
        emit({ event: 'error', data: { code: 'internal_error' } });
      } finally {
        console.log(JSON.stringify({ event: 'agents_chat', agent: agent.name, stop }));
        if (open) {
          try {
            controller.close();
          } catch {
            /* already closed by a disconnect */
          }
        }
      }
    },
  });
  const headers = securityHeaders();
  headers.set('content-type', 'text/event-stream; charset=utf-8');
  return new Response(stream, { status: 200, headers });
}
