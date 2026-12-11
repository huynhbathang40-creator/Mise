// Proposals: store-time checks, storage with CAS, and the from-scratch re-validation Approve runs (ADR 0005,
// docs/08 AC1.3, AC1.4). Owner: agent-console-engineer.
// No route accepts file content from the browser: proposals are created only by the `propose_change` tool, here.
import { createHash } from 'node:crypto';
import {
  MODEL_NAME_IN_TITLE,
  PROPOSAL_MAX_BYTES,
  PROPOSAL_MAX_FILES,
  proposalSchema,
  proposeChangeInputSchema,
} from '../../../src/contracts/proposal.ts';
import type { Proposal, ProposalStatus } from '../../../src/contracts/proposal.ts';
import type { ConsoleStore } from './console-store.ts';
import type { TreeEntry } from './github.ts';
import { checkWritePaths } from './paths.ts';
import { screenFiles } from './screen.ts';
import type { ScreenHit } from './screen.ts';

export const STUCK_APPROVING_MS = 2 * 60 * 1000;

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

/** Git's blob id for a text: sha1("blob <bytes>\0" + bytes). Lets us see "update with unchanged content" locally. */
export function gitBlobSha(text: string): string {
  const bytes = Buffer.from(text, 'utf8');
  return createHash('sha1').update(`blob ${bytes.length}\u0000`).update(bytes).digest('hex');
}

/** Deterministic id (AC1.3): a replayed tool call (job retry, double-processed stream) maps to the same key. */
export function proposalIdFor(sourceId: string, toolUseId: string): string {
  return createHash('sha256').update(`${sourceId}:${toolUseId}`).digest('base64url').slice(0, 22);
}

/** Built only on the server; never the rationale, the model or any model text (ADR 0005, team rule 8). */
export function commitMessage(p: Pick<Proposal, 'agent' | 'title' | 'id'>): string {
  return `agent(${p.agent}): ${p.title}\n\nProposal ${p.id}, approved in /agents.`;
}

export interface StoreContext {
  store: ConsoleStore;
  baseSha: string;
  /** The tree at baseSha (cached per turn by the caller). */
  tree: () => Promise<TreeEntry[]>;
  source: { kind: 'chat' | 'job'; id: string };
  toolUseId: string;
  agent: string;
  modelId: string;
  createdBy: string;
  now: Date;
}

export type StoreResult =
  | { ok: true; id: string; title: string; paths: string[]; flags: ScreenHit[]; duplicate: boolean }
  | { ok: false; errors: string[] };

function zodErrors(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>): string[] {
  return issues.slice(0, 20).map((i) => `${i.path.map(String).join('.') || 'input'}: ${i.message}`);
}

/** Tree checks (AC1.3): create must not exist; update/delete must exist as a plain file; update must change it. */
function treeProblems(
  files: ReadonlyArray<{ path: string; action: string; content: string | null }>,
  tree: TreeEntry[],
): string[] {
  const byPath = new Map(tree.map((e) => [e.path, e]));
  const byLower = new Map(tree.map((e) => [e.path.toLowerCase(), e]));
  const out: string[] = [];
  for (const f of files) {
    const hit = byPath.get(f.path);
    if (f.action === 'create') {
      if (byLower.has(f.path.toLowerCase())) out.push(`${f.path}: create_exists`);
      const parts = f.path.split('/');
      for (let i = 1; i < parts.length; i++) {
        const parent = byPath.get(parts.slice(0, i).join('/'));
        if (parent && parent.type !== 'tree') out.push(`${f.path}: parent_is_not_a_folder`);
      }
      continue;
    }
    if (!hit) {
      out.push(`${f.path}: ${f.action}_missing`);
      continue;
    }
    if (hit.type !== 'blob' || hit.mode !== '100644') {
      out.push(`${f.path}: mode_${hit.mode}_not_allowed`);
      continue;
    }
    if (f.action === 'update' && f.content !== null && gitBlobSha(f.content) === hit.sha) out.push(`${f.path}: update_unchanged`);
  }
  return out;
}

/** The `propose_change` tool body: validate everything, then store `pending` with `onlyIfNew`. Writes nothing to GitHub. */
export async function storeProposal(input: unknown, ctx: StoreContext): Promise<StoreResult> {
  const parsed = proposeChangeInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error.issues) };
  const p = parsed.data;
  const paths = checkWritePaths(p.files.map((f) => f.path));
  if (!paths.ok) return { ok: false, errors: paths.problems.map((x) => `${x.path}: ${x.rule}${x.pattern ? ` (${x.pattern})` : ''}`) };
  const screening = screenFiles(p.files);
  if (screening.blocked.length > 0) {
    return { ok: false, errors: screening.blocked.slice(0, 20).map((h) => `${h.path}:${h.line}: blocked_${h.rule}`) };
  }
  let tree: TreeEntry[];
  try {
    tree = await ctx.tree();
  } catch {
    return { ok: false, errors: ['repository_unavailable'] };
  }
  const tp = treeProblems(p.files, tree);
  if (tp.length > 0) return { ok: false, errors: tp };

  const id = proposalIdFor(ctx.source.id, ctx.toolUseId);
  const record: Proposal = {
    id,
    status: 'pending',
    source: ctx.source,
    agent: ctx.agent,
    modelId: ctx.modelId,
    title: p.title,
    rationale: p.rationale,
    baseSha: ctx.baseSha,
    files: p.files.map((f) => ({
      path: f.path,
      action: f.action,
      content: f.content,
      bytes: f.content === null ? 0 : Buffer.byteLength(f.content, 'utf8'),
      sha256: f.content === null ? null : sha256(f.content),
    })),
    screening: { blocked: [], flags: screening.flags },
    usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    createdAt: ctx.now.toISOString(),
    createdBy: ctx.createdBy,
  };
  const checked = proposalSchema.safeParse(record);
  if (!checked.success) return { ok: false, errors: zodErrors(checked.error.issues) };
  const written = await ctx.store.write(id, checked.data, { onlyIfNew: true });
  return { ok: true, id, title: p.title, paths: p.files.map((f) => f.path), flags: screening.flags, duplicate: !written };
}

export interface LoadedProposal {
  proposal: Proposal;
  etag: string;
}

/** Strong read. `invalid` when the stored record no longer parses (tampered or damaged). */
export async function loadProposal(
  store: ConsoleStore,
  id: string,
): Promise<{ ok: true; value: LoadedProposal } | { ok: false; reason: 'not_found' | 'invalid'; etag?: string; raw?: unknown }> {
  const hit = await store.read(id);
  if (hit === null) return { ok: false, reason: 'not_found' };
  const parsed = proposalSchema.safeParse(hit.value);
  if (!parsed.success) return { ok: false, reason: 'invalid', etag: hit.etag, raw: hit.value };
  return { ok: true, value: { proposal: parsed.data, etag: hit.etag } };
}

/** CAS update. Returns false when another writer won. */
export async function updateProposal(store: ConsoleStore, current: LoadedProposal, patch: Partial<Proposal>): Promise<boolean> {
  const next = { ...current.proposal, ...patch } as Proposal;
  for (const k of Object.keys(next) as Array<keyof Proposal>) if (next[k] === undefined) delete next[k];
  return store.write(current.proposal.id, next, { onlyIfMatch: current.etag });
}

/** Move to a status, dropping fields that only belong to other statuses. */
export function withStatus(p: Proposal, status: ProposalStatus, extra: Partial<Proposal> = {}): Partial<Proposal> {
  const patch: Partial<Proposal> = { status, ...extra };
  if (status !== 'approving') patch.approvingSince = undefined;
  return patch;
}

/**
 * Approve step 3 (ADR 0005): re-validate from scratch, never trusting the store-time result. Returns the problems
 * (empty = fine) and the screening flags recomputed now.
 */
export function revalidate(p: Proposal): { problems: string[]; flags: ScreenHit[] } {
  const problems: string[] = [];
  const parsed = proposalSchema.safeParse(p);
  if (!parsed.success) problems.push(...zodErrors(parsed.error.issues));
  const paths = checkWritePaths(p.files.map((f) => f.path));
  if (!paths.ok) problems.push(...paths.problems.map((x) => `${x.path}: ${x.rule}${x.pattern ? ` (${x.pattern})` : ''}`));
  if (p.files.length > PROPOSAL_MAX_FILES) problems.push('too_many_files');
  let total = 0;
  for (const f of p.files) {
    if ((f.action === 'delete') !== (f.content === null)) problems.push(`${f.path}: action_content_mismatch`);
    if (f.content !== null) {
      total += Buffer.byteLength(f.content, 'utf8');
      if (f.sha256 !== sha256(f.content)) problems.push(`${f.path}: content_hash_mismatch`);
    }
  }
  if (total > PROPOSAL_MAX_BYTES) problems.push('too_large');
  if (MODEL_NAME_IN_TITLE.test(p.title)) problems.push('title_names_a_model');
  const screening = screenFiles(p.files);
  problems.push(...screening.blocked.map((h) => `${h.path}:${h.line}: blocked_${h.rule}`));
  return { problems, flags: screening.flags };
}

/** List keys (ids). Proposal ids are 22 base64url chars; other keys never live in this store. */
export async function listProposalIds(store: ConsoleStore): Promise<string[]> {
  return (await store.list('')).filter((k) => /^[A-Za-z0-9_-]{22}$/.test(k));
}
