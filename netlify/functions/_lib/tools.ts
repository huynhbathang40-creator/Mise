// The four agent tools and the manual tool loop shared by chat and jobs (docs/08 §2, AC1.2 step 5-7, AC1.4).
// Owner: agent-console-engineer. There is no shell, network, commit, approve, write or Blobs tool: a call to any other
// name gets `is_error: true` and nothing runs.
//
// Per model call: reserve budget -> stream -> settle (D15, D20). Stop reasons: end_turn -> done; tool_use -> validate
// each input with zod, run, return ALL tool_results in ONE user message; refusal -> stop, run no tools, never retry on
// another model (D20); max_tokens with a tool_use -> do not run it (truncated input).
import { z } from 'zod';
import type { Anthropic } from './anthropic.ts';
import type { AgentEntry, AgentsIndex } from './agents.ts';
import { estimateReserve, reserve } from './budget.ts';
import type { ChatStreamEvent } from '../../../src/contracts/proposal.ts';
import type { ConsoleDeps } from './console.ts';
import { addMonthTokens, logUsage, usageNumbers } from './console.ts';
import type { Gh, TreeEntry } from './github.ts';
import { getBlobText, getTreeAt } from './github.ts';
import { checkReadPath, isReadable } from './paths.ts';
import { storeProposal } from './proposals.ts';

const READ_MAX_BYTES = 100 * 1024;
const READ_MAX_LINES = 2000;
const LIST_MAX = 2000;
const SEARCH_MAX_FILES = 200;
const SEARCH_MAX_HITS = 100;
const BLOB_MAX_BYTES = 1024 * 1024;

const nullableInt = { anyOf: [{ type: 'integer' }, { type: 'null' }] };

/** Fixed order and bytes: part of the cached prefix (tools -> system -> messages). */
export const TOOLS: Anthropic.Tool[] = [
  {
    name: 'list_files',
    description:
      'List files and folders in the repository under a folder, at the commit this turn is pinned to. Use "" for the repository root.',
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['dir'],
      properties: { dir: { type: 'string', description: 'Folder path relative to the repository root, no leading slash.' } },
    },
  },
  {
    name: 'read_file',
    description:
      'Read a text file from the repository (up to 2,000 lines or 100 KB per call). Use startLine/endLine (1-based, inclusive) to read on; pass null for the start or end.',
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['path', 'startLine', 'endLine'],
      properties: { path: { type: 'string' }, startLine: nullableInt, endLine: nullableInt },
    },
  },
  {
    name: 'search',
    description:
      'Case-insensitive literal text search (not a regex) in text files under a folder. Returns up to 100 "path:line: text" hits. Narrow the folder for better results.',
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['query', 'dir'],
      properties: { query: { type: 'string', description: '2 to 200 characters.' }, dir: { type: 'string' } },
    },
  },
  {
    name: 'propose_change',
    description:
      'Propose file changes for the owner to review. Writes nothing: it stores a proposal that the owner approves or rejects. ' +
      'Give the FULL new content of every created or updated file; content is null for a delete. Only src/, tests/, docs/ ' +
      'and public/locales/ minus the deny list; at most 20 files and 200 KB. Title: one line, at most 72 characters, never a model name.',
    strict: true,
    eager_input_streaming: true,
    input_schema: {
      type: 'object',
      additionalProperties: false,
      required: ['title', 'rationale', 'files'],
      properties: {
        title: { type: 'string' },
        rationale: { type: 'string' },
        files: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['path', 'action', 'content'],
            properties: {
              path: { type: 'string' },
              action: { type: 'string', enum: ['create', 'update', 'delete'] },
              content: { anyOf: [{ type: 'string' }, { type: 'null' }] },
            },
          },
        },
      },
    },
  },
];

const listInput = z.object({ dir: z.string().max(300) }).strict();
const readInput = z
  .object({ path: z.string().min(1).max(300), startLine: z.number().int().min(1).nullable(), endLine: z.number().int().min(1).nullable() })
  .strict();
const searchInput = z.object({ query: z.string().min(2).max(200), dir: z.string().max(300) }).strict();

export interface LoopLimits {
  maxCalls: number;
  maxTokensPerCall: number;
  effort: 'medium' | 'high';
  /** Wall-clock deadline (ms since epoch) after which no new model call starts. */
  deadline: number;
  /** Abort a call still running at this time (chat: 55 s). */
  hardDeadline?: number;
  /** Per-job token cap across calls (counted tokens). */
  maxCountedTokens?: number;
}

export type LoopStop =
  | 'end_turn'
  | 'refusal'
  | 'truncated'
  | 'max_tokens'
  | 'continue_as_job'
  | 'deadline'
  | 'cap_reached'
  | 'budget_exhausted'
  | 'budget_unavailable'
  | 'cancelled'
  | 'aborted'
  | 'model_error'
  | 'model_rate_limited'
  | 'model_overloaded';

export interface LoopContext {
  deps: ConsoleDeps;
  agents: AgentsIndex;
  agent: AgentEntry;
  modelId: string;
  sub: string;
  baseSha: string;
  source: { kind: 'chat' | 'job'; id: string };
  limits: LoopLimits;
  emit: (ev: ChatStreamEvent) => void;
  signal?: AbortSignal;
  /** Jobs: checked before every model call (cancel flag). */
  shouldCancel?: () => Promise<boolean>;
  /** Jobs: called after each model reply (before tools) and after tools, with the history so far. */
  checkpoint?: (phase: 'assistant_received' | 'tools_done', messages: Anthropic.MessageParam[]) => Promise<void>;
  /** Called after each settled call with its counted tokens. */
  onCounted?: (counted: number) => void;
}

export interface LoopResult {
  stop: LoopStop;
  messages: Anthropic.MessageParam[];
  calls: number;
  counted: number;
  proposals: string[];
}

/** Request body for one model call (CN24): mapped model, adaptive thinking, explicit effort, cached system, 4 tools. */
export function buildParams(ctx: LoopContext, messages: Anthropic.MessageParam[]): Anthropic.MessageStreamParams {
  return {
    model: ctx.modelId,
    max_tokens: ctx.limits.maxTokensPerCall,
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort: ctx.limits.effort },
    tool_choice: { type: 'auto' },
    tools: TOOLS,
    system: ctx.agents.system(ctx.agent),
    messages,
  };
}

function errorStop(e: unknown): LoopStop {
  const status = (e as { status?: unknown }).status;
  const name = (e as { name?: unknown }).name;
  if (name === 'APIUserAbortError' || name === 'AbortError') return 'aborted';
  if (status === 429) return 'model_rate_limited';
  if (status === 529 || name === 'OverloadedError') return 'model_overloaded';
  return 'model_error';
}

/** Read tools share one lazily loaded tree per loop (pinned to baseSha). */
class RepoView {
  #tree: Promise<TreeEntry[]> | null = null;
  constructor(
    private readonly gh: Gh,
    private readonly baseSha: string,
  ) {}
  tree(): Promise<TreeEntry[]> {
    this.#tree ??= getTreeAt(this.gh, this.baseSha).then((t) => t.entries);
    return this.#tree;
  }
}

type ToolOutcome = { content: string; isError: boolean };
const err = (message: string): ToolOutcome => ({ content: JSON.stringify({ error: message }), isError: true });
const ok = (value: unknown): ToolOutcome => ({ content: JSON.stringify(value), isError: false });

async function runTool(block: Anthropic.ToolUseBlock, ctx: LoopContext, repo: RepoView): Promise<ToolOutcome> {
  try {
    switch (block.name) {
      case 'list_files': {
        const p = listInput.safeParse(block.input);
        if (!p.success) return err('invalid input');
        const dir = p.data.dir.replace(/\/+$/, '');
        const check = checkReadPath(dir, { allowRoot: true });
        if (!check.ok) return err(`path rejected: ${check.rule}`);
        ctx.emit({ event: 'tool', data: { name: 'list_files', target: dir || '.' } });
        const prefix = dir === '' ? '' : `${dir}/`;
        const entries = (await repo.tree())
          .filter((e) => e.path.startsWith(prefix) && isReadable(e.path))
          .map((e) => (e.type === 'tree' ? `${e.path}/` : e.path));
        return ok({ dir: dir || '.', entries: entries.slice(0, LIST_MAX), truncated: entries.length > LIST_MAX ? 'narrow dir' : false });
      }
      case 'read_file': {
        const p = readInput.safeParse(block.input);
        if (!p.success) return err('invalid input');
        const check = checkReadPath(p.data.path);
        if (!check.ok) return err(`path rejected: ${check.rule}`);
        ctx.emit({ event: 'tool', data: { name: 'read_file', target: p.data.path } });
        const entry = (await repo.tree()).find((e) => e.path === p.data.path);
        if (!entry || entry.type !== 'blob') return err('not a file at this commit');
        if ((entry.size ?? 0) > BLOB_MAX_BYTES) return err('file too large to read');
        const text = await getBlobText(ctx.deps.github(), entry.sha);
        if (text === null) return err('binary file');
        const lines = text.split('\n');
        const start = p.data.startLine ?? 1;
        let end = Math.min(p.data.endLine ?? lines.length, lines.length, start + READ_MAX_LINES - 1);
        let content = lines.slice(start - 1, end).join('\n');
        while (Buffer.byteLength(content, 'utf8') > READ_MAX_BYTES && end > start) {
          end = start + Math.floor((end - start) / 2);
          content = lines.slice(start - 1, end).join('\n');
        }
        return ok({
          path: p.data.path,
          startLine: start,
          endLine: end,
          totalLines: lines.length,
          more: end < lines.length ? `read on with startLine ${end + 1}` : false,
          content,
        });
      }
      case 'search': {
        const p = searchInput.safeParse(block.input);
        if (!p.success) return err('invalid input (query is 2 to 200 characters)');
        const dir = p.data.dir.replace(/\/+$/, '');
        const check = checkReadPath(dir, { allowRoot: true });
        if (!check.ok) return err(`path rejected: ${check.rule}`);
        ctx.emit({ event: 'tool', data: { name: 'search', target: p.data.query.slice(0, 80) } });
        const prefix = dir === '' ? '' : `${dir}/`;
        const files = (await repo.tree())
          .filter((e) => e.type === 'blob' && e.path.startsWith(prefix) && isReadable(e.path) && (e.size ?? 0) <= READ_MAX_BYTES)
          .slice(0, SEARCH_MAX_FILES);
        const needle = p.data.query.toLowerCase();
        const hits: string[] = [];
        for (let i = 0; i < files.length && hits.length < SEARCH_MAX_HITS; i += 8) {
          const batch = files.slice(i, i + 8);
          const texts = await Promise.all(batch.map((f) => getBlobText(ctx.deps.github(), f.sha).catch(() => null)));
          batch.forEach((f, j) => {
            const text = texts[j];
            if (!text) return;
            text.split('\n').forEach((line, n) => {
              if (hits.length < SEARCH_MAX_HITS && line.toLowerCase().includes(needle)) hits.push(`${f.path}:${n + 1}: ${line.slice(0, 300)}`);
            });
          });
        }
        return ok({ query: p.data.query, filesScanned: files.length, hits });
      }
      case 'propose_change': {
        const res = await storeProposal(block.input, {
          store: ctx.deps.stores.proposals,
          baseSha: ctx.baseSha,
          tree: () => repo.tree(),
          source: ctx.source,
          toolUseId: block.id,
          agent: ctx.agent.name,
          modelId: ctx.modelId,
          createdBy: ctx.sub,
          now: ctx.deps.now(),
        });
        if (!res.ok) return { content: JSON.stringify({ error: 'proposal rejected', rules: res.errors }), isError: true };
        ctx.emit({ event: 'proposal', data: { id: res.id, title: res.title, paths: res.paths, flags: res.flags.length } });
        return ok({ proposalId: res.id, status: 'pending', flags: res.flags.map((f) => `${f.path}:${f.line}: ${f.rule}`) });
      }
      default:
        return err('unknown tool');
    }
  } catch {
    return err('tool failed');
  }
}

/** The manual tool loop. `messages` must end with the new user message; it is never mutated. */
export async function runToolLoop(start: Anthropic.MessageParam[], ctx: LoopContext): Promise<LoopResult> {
  const messages = [...start];
  const repo = new RepoView(ctx.deps.github(), ctx.baseSha);
  const proposals: string[] = [];
  let calls = 0;
  let counted = 0;
  const done = (stop: LoopStop): LoopResult => ({ stop, messages, calls, counted, proposals });

  /** Run every tool_use of one assistant message and append ALL results in ONE user message. */
  const runTools = async (toolUses: Anthropic.ToolUseBlock[]) => {
    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of toolUses) {
      const outcome = await runTool(block, ctx, repo);
      if (block.name === 'propose_change' && !outcome.isError) {
        const id = (JSON.parse(outcome.content) as { proposalId?: string }).proposalId;
        if (id) proposals.push(id);
      }
      results.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content: outcome.content,
        ...(outcome.isError ? { is_error: true } : {}),
      });
    }
    messages.push({ role: 'user', content: results });
    await ctx.checkpoint?.('tools_done', messages);
  };

  // Resume (job retry from an `assistant_received` checkpoint): run the same tool_use ids again. Proposal ids are
  // derived from them, so a replay stores nothing new (CN56).
  const last = messages[messages.length - 1];
  if (last && last.role === 'assistant' && Array.isArray(last.content)) {
    const pending = last.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (pending.length > 0) await runTools(pending);
  }

  for (;;) {
    if (ctx.signal?.aborted) return done('aborted');
    if (ctx.shouldCancel && (await ctx.shouldCancel())) return done('cancelled');
    if (calls >= ctx.limits.maxCalls) return done(ctx.source.kind === 'chat' ? 'continue_as_job' : 'cap_reached');
    if (ctx.limits.maxCountedTokens !== undefined && counted >= ctx.limits.maxCountedTokens) return done('cap_reached');
    if (ctx.deps.now().getTime() >= ctx.limits.deadline) return done(ctx.source.kind === 'chat' ? 'continue_as_job' : 'deadline');

    const params = buildParams(ctx, messages);
    const bytes = Buffer.byteLength(JSON.stringify({ s: params.system, t: params.tools, m: params.messages }), 'utf8');
    const res = await reserve('agents', estimateReserve(bytes, params.max_tokens), {
      store: ctx.deps.stores.budget,
      now: ctx.deps.now(),
    });
    if (!res.ok) return done(res.reason === 'over_budget' ? 'budget_exhausted' : 'budget_unavailable');
    calls++;

    const controller = new AbortController();
    const onAbort = () => controller.abort();
    ctx.signal?.addEventListener('abort', onAbort);
    const timer =
      ctx.limits.hardDeadline !== undefined
        ? setTimeout(onAbort, Math.max(0, ctx.limits.hardDeadline - ctx.deps.now().getTime()))
        : undefined;
    let msg: Anthropic.Message;
    try {
      const stream = ctx.deps.anthropic().messages.stream(params, { signal: controller.signal });
      stream.on('text', (delta) => ctx.emit({ event: 'text', data: { delta } }));
      stream.on('thinking', (delta) => ctx.emit({ event: 'thinking', data: { text: delta } }));
      msg = await stream.finalMessage();
    } catch (e) {
      // Usage unknown: the reservation stays counted (fails safe).
      counted += res.reservation.reserved;
      ctx.onCounted?.(res.reservation.reserved);
      const stop = errorStop(e);
      if (stop === 'aborted' && !ctx.signal?.aborted) return done(ctx.source.kind === 'chat' ? 'continue_as_job' : 'aborted');
      return done(stop);
    } finally {
      ctx.signal?.removeEventListener('abort', onAbort);
      if (timer !== undefined) clearTimeout(timer);
    }

    const settled = await res.reservation.settle(msg.usage);
    counted += settled.counted;
    ctx.onCounted?.(settled.counted);
    const u = usageNumbers(msg.usage);
    ctx.emit({ event: 'usage', data: u });
    await logUsage(ctx.deps, {
      route: ctx.source.kind,
      agent: ctx.agent.name,
      modelId: typeof msg.model === 'string' ? msg.model : ctx.modelId,
      ...u,
      counted: settled.counted,
      ref: ctx.source.id,
    });
    await addMonthTokens(ctx.deps, settled.counted);

    // D20: a refusal ends the turn; no tools run and no other model is tried.
    if (msg.stop_reason === 'refusal') return done('refusal');

    const toolUses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
    if (msg.stop_reason === 'max_tokens' && toolUses.length > 0) return done('truncated'); // never run a cut-off tool input

    messages.push({ role: 'assistant', content: msg.content as Anthropic.ContentBlockParam[] });
    if (msg.stop_reason === 'max_tokens') return done('max_tokens');
    if (msg.stop_reason !== 'tool_use' || toolUses.length === 0) return done('end_turn');
    await ctx.checkpoint?.('assistant_received', messages);

    await runTools(toolUses);
  }
}
