// GitHub client for the Agent Console (D2, D3, docs/08 §4 and AC1.2 Approve, ADR 0005). Owner: agent-console-engineer.
// Fine-grained PAT (this repo only, Contents read/write, 90 days) in GITHUB_TOKEN; repo "owner/name" in GITHUB_REPO.
// The only host is api.github.com; there is no host or URL parameter anywhere. The token is never logged.
//
// Approve = ONE atomic Git Data API commit straight to main (knowledge example 01, the stale rule):
//   GET ref -> head !== expectedBaseSha -> stale (nothing else touches GitHub, no rebuild on the new head)
//   GET commit -> blobs -> tree (base_tree = head tree, deletes sha:null, every entry 100644) -> commit (parents [head])
//   -> record pendingCommitSha -> ONE PATCH refs/heads/main {force:false}
//   200 committed | 422 stale (no retry) | 401 token invalid | 403/429 rate limited
//   unknown (timeout/5xx/network) -> re-read the ref: = pending -> committed; = head -> pending; else stale. Never a 2nd PATCH.
import { readEnv, requireEnv } from './env.ts';

export const GITHUB_API = 'https://api.github.com';
const TIMEOUT_MS = 10_000;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const SHA = /^[0-9a-f]{40}$/;

export interface GhResponse {
  status: number; // 0 = network error or timeout (result unknown)
  json: unknown;
}

export type Gh = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown) => Promise<GhResponse>;

/** The production client. Throws MissingEnvError when GITHUB_TOKEN or GITHUB_REPO is unset (callers answer 503). */
export function createGh(): Gh {
  const token = requireEnv('GITHUB_TOKEN');
  const repo = requireEnv('GITHUB_REPO');
  if (!REPO.test(repo)) throw new Error('GITHUB_REPO must be owner/name');
  return async (method, path, body) => {
    if (!path.startsWith('/')) throw new Error('path must start with /');
    try {
      const res = await fetch(`${GITHUB_API}/repos/${repo}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'content-type': 'application/json',
          'user-agent': 'mise-agent-console',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { status: res.status, json: await res.json().catch(() => null) };
    } catch {
      return { status: 0, json: null };
    }
  };
}

/** Days until the PAT expires (GITHUB_TOKEN_EXPIRES_AT, an ISO date), for the console banner. Null when unknown. */
export function tokenDaysLeft(now: Date = new Date()): number | null {
  const raw = readEnv('GITHUB_TOKEN_EXPIRES_AT');
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? Math.floor((t - now.getTime()) / 86_400_000) : null;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    readonly step: string,
  ) {
    super(`github ${step} ${status}`);
    this.name = 'GitHubError';
  }
}

export async function getMainSha(gh: Gh): Promise<string> {
  const r = await gh('GET', '/git/ref/heads/main');
  const sha = obj(obj(r.json).object).sha;
  if (r.status !== 200 || typeof sha !== 'string' || !SHA.test(sha)) throw new GitHubError(r.status, 'ref');
  return sha;
}

export async function getCommitTreeSha(gh: Gh, commitSha: string): Promise<string> {
  const r = await gh('GET', `/git/commits/${commitSha}`);
  const sha = obj(obj(r.json).tree).sha;
  if (r.status !== 200 || typeof sha !== 'string') throw new GitHubError(r.status, 'commit');
  return sha;
}

export interface TreeEntry {
  path: string;
  mode: string;
  type: 'blob' | 'tree' | 'commit';
  sha: string;
  size?: number;
}

/** The whole tree of a commit (recursive). `truncated` is GitHub's flag for very large trees. */
export async function getTreeAt(gh: Gh, commitSha: string): Promise<{ entries: TreeEntry[]; truncated: boolean }> {
  const treeSha = await getCommitTreeSha(gh, commitSha);
  const r = await gh('GET', `/git/trees/${treeSha}?recursive=1`);
  const body = obj(r.json);
  if (r.status !== 200 || !Array.isArray(body.tree)) throw new GitHubError(r.status, 'tree');
  const entries: TreeEntry[] = [];
  for (const raw of body.tree) {
    const e = obj(raw);
    if (typeof e.path !== 'string' || typeof e.mode !== 'string' || typeof e.sha !== 'string') continue;
    if (e.type !== 'blob' && e.type !== 'tree' && e.type !== 'commit') continue;
    entries.push({ path: e.path, mode: e.mode, type: e.type, sha: e.sha, ...(typeof e.size === 'number' ? { size: e.size } : {}) });
  }
  return { entries, truncated: body.truncated === true };
}

/** A blob's text. Null when it is not valid UTF-8 text (binary), so callers never show it. */
export async function getBlobText(gh: Gh, blobSha: string): Promise<string | null> {
  const r = await gh('GET', `/git/blobs/${blobSha}`);
  const body = obj(r.json);
  if (r.status !== 200 || typeof body.content !== 'string') throw new GitHubError(r.status, 'blob');
  const bytes = Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8');
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return text.includes('\u0000') ? null : text;
  } catch {
    return null;
  }
}

export interface CommitFile {
  path: string;
  /** null = delete */
  content: string | null;
}

export type CommitOutcome =
  | { status: 'committed'; commitSha: string }
  | { status: 'stale' }
  | { status: 'pending'; code: 'try_again' | 'github_token_invalid' | 'github_rate_limited' | 'github_error' };

function failCode(status: number): 'github_token_invalid' | 'github_rate_limited' | 'github_error' {
  if (status === 401) return 'github_token_invalid';
  if (status === 403 || status === 429) return 'github_rate_limited';
  return 'github_error';
}

/**
 * The atomic Approve commit. `recordPending` is called with the new commit sha BEFORE the ref update (the caller
 * stores it on the proposal with CAS, so a crash can be reconciled). If it returns false, nothing is pushed.
 */
export async function commitAtomic(
  gh: Gh,
  files: readonly CommitFile[],
  message: string,
  expectedBaseSha: string,
  recordPending: (commitSha: string) => Promise<boolean>,
): Promise<CommitOutcome> {
  const ref = await gh('GET', '/git/ref/heads/main');
  const head = obj(obj(ref.json).object).sha;
  if (ref.status !== 200 || typeof head !== 'string') return { status: 'pending', code: failCode(ref.status) };
  if (head !== expectedBaseSha) return { status: 'stale' };

  const commit = await gh('GET', `/git/commits/${head}`);
  const baseTree = obj(obj(commit.json).tree).sha;
  if (commit.status !== 200 || typeof baseTree !== 'string') return { status: 'pending', code: failCode(commit.status) };

  const entries: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string | null }> = [];
  const writes = files.filter((f) => f.content !== null);
  // 4 blobs in parallel at a time.
  for (let i = 0; i < writes.length; i += 4) {
    const batch = writes.slice(i, i + 4);
    const made = await Promise.all(
      batch.map((f) =>
        gh('POST', '/git/blobs', { content: Buffer.from(f.content as string, 'utf8').toString('base64'), encoding: 'base64' }),
      ),
    );
    for (let j = 0; j < batch.length; j++) {
      const r = made[j] as GhResponse;
      const sha = obj(r.json).sha;
      if (r.status !== 201 || typeof sha !== 'string') return { status: 'pending', code: failCode(r.status) };
      entries.push({ path: (batch[j] as CommitFile).path, mode: '100644', type: 'blob', sha });
    }
  }
  for (const f of files) if (f.content === null) entries.push({ path: f.path, mode: '100644', type: 'blob', sha: null });

  const tree = await gh('POST', '/git/trees', { base_tree: baseTree, tree: entries });
  const treeSha = obj(tree.json).sha;
  if (tree.status !== 201 || typeof treeSha !== 'string') return { status: 'pending', code: failCode(tree.status) };

  const created = await gh('POST', '/git/commits', { message, tree: treeSha, parents: [head] });
  const newSha = obj(created.json).sha;
  if (created.status !== 201 || typeof newSha !== 'string') return { status: 'pending', code: failCode(created.status) };

  if (!(await recordPending(newSha))) return { status: 'pending', code: 'try_again' };

  // The one ref update. The literal `false`: no code path sets force to true.
  const upd = await gh('PATCH', '/git/refs/heads/main', { sha: newSha, force: false });
  if (upd.status === 200) return { status: 'committed', commitSha: newSha };
  if (upd.status === 422) return { status: 'stale' };
  if (upd.status === 401 || upd.status === 403 || upd.status === 429) return { status: 'pending', code: failCode(upd.status) };
  return reconcile(gh, newSha, head);
}

/** Result unknown (or a stuck `approving`): read the ref once and decide. Never PATCHes. */
export async function reconcile(gh: Gh, pendingCommitSha: string | undefined, baseSha: string): Promise<CommitOutcome> {
  const again = await gh('GET', '/git/ref/heads/main');
  const now = obj(obj(again.json).object).sha;
  if (again.status !== 200 || typeof now !== 'string') return { status: 'pending', code: 'try_again' };
  if (pendingCommitSha !== undefined && now === pendingCommitSha) return { status: 'committed', commitSha: now };
  if (now === baseSha) return { status: 'pending', code: 'try_again' };
  return { status: 'stale' };
}
