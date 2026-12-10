// Approve -> ONE atomic commit on main with the GitHub Git Data API (decision D2), using only the
// fine-grained PAT's Contents read/write permission. Flow (docs.github.com/en/rest/git, 2026-12-10):
//   GET  /repos/{o}/{r}/git/ref/heads/main            (Contents: read)
//   GET  /repos/{o}/{r}/git/commits/{sha}             (Contents: read)  -> base tree sha
//   POST /repos/{o}/{r}/git/trees  {base_tree, tree[]} (Contents: write) -> new tree
//   POST /repos/{o}/{r}/git/commits {message, tree, parents:[head]}    -> new commit
//   PATCH /repos/{o}/{r}/git/refs/heads/main {sha, force:false}         -> fast-forward only
// If main moved between GET and PATCH, GitHub answers 422 (not a fast-forward): we rebuild on the
// new head ONCE, and only if none of the proposal's files changed upstream; else fail closed.
// Runs against an in-memory mock of those endpoints (no network, no token).
// Run: (cd knowledge && node_modules/.bin/tsx agent-console-engineer/examples/01-approve-atomic-commit.mts)
import { createHash } from 'node:crypto';

type FileChange = { path: string; content: string | null };   // null = delete
type Gh = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;

export function makeGh(fetchImpl: typeof fetch, token: string, owner: string, repo: string): Gh {
  return async (method, path, body) => {
    const r = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
}

export async function commitProposal(gh: Gh, files: FileChange[], message: string, expectedHead: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const ref = await gh('GET', '/git/ref/heads/main');
    if (ref.status !== 200) throw new Error(`ref ${ref.status}`);
    const head: string = ref.json.object.sha;
    if (head !== expectedHead) {
      // main moved since the diff was reviewed: only continue if our files are untouched upstream
      const cmp = await gh('GET', `/compare/${expectedHead}...${head}`);
      const touched = new Set((cmp.json?.files ?? []).map((f: any) => f.filename));
      if (files.some((f) => touched.has(f.path))) return { ok: false as const, why: 'conflict: files changed on main since review' };
    }
    const commit = await gh('GET', `/git/commits/${head}`);
    const tree = await gh('POST', '/git/trees', {
      base_tree: commit.json.tree.sha,
      tree: files.map((f) => f.content === null
        ? { path: f.path, mode: '100644', type: 'blob', sha: null }            // delete
        : { path: f.path, mode: '100644', type: 'blob', content: f.content }), // inline UTF-8 blob
    });
    if (tree.status !== 201) throw new Error(`tree ${tree.status}`);
    const created = await gh('POST', '/git/commits', { message, tree: tree.json.sha, parents: [head] });
    if (created.status !== 201) throw new Error(`commit ${created.status}`);
    const upd = await gh('PATCH', '/git/refs/heads/main', { sha: created.json.sha, force: false });
    if (upd.status === 200) return { ok: true as const, sha: created.json.sha as string, attempts: attempt + 1 };
    if (upd.status !== 422) throw new Error(`ref update ${upd.status}`);
    expectedHead = head; // lost a race: loop once, re-checking conflicts against the newer head
  }
  return { ok: false as const, why: 'main kept moving; try again' };
}

// ---- in-memory mock of the Git Data endpoints -------------------------------------------
function mockGitHub() {
  const sha = (o: unknown) => createHash('sha1').update(JSON.stringify(o)).digest('hex');
  const trees = new Map<string, Record<string, string>>();       // tree sha -> {path: content}
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const t0 = { 'src/a.ts': 'export const a = 1;\n', 'docs/x.md': '# x\n' };
  const tree0 = sha(t0); trees.set(tree0, t0);
  const c0 = sha({ tree0 }); commits.set(c0, { tree: tree0, parents: [], message: 'init' });
  const state = { main: c0, calls: [] as string[], raceOnce: false, raceTouches: '' };
  const isAncestor = (anc: string, desc: string): boolean =>
    anc === desc || (commits.get(desc)?.parents ?? []).some((p) => isAncestor(anc, p));
  const filesOf = (c: string) => trees.get(commits.get(c)!.tree)!;

  const fetchImpl = (async (url: string, init: RequestInit) => {
    const u = new URL(url); const p = u.pathname.replace('/repos/o/r', ''); const m = init.method!;
    state.calls.push(`${m} ${p.split('/').slice(0, 4).join('/')}`);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const res = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });
    if ((init.headers as any).authorization !== 'Bearer test-pat') return res(401, {});
    if (m === 'GET' && p === '/git/ref/heads/main') {
      if (state.raceOnce) {  // someone else pushes right after we read
        state.raceOnce = false;
        const files = { ...filesOf(state.main), [state.raceTouches]: 'other change\n' };
        const t = sha(files); trees.set(t, files);
        const c = sha({ t, p: state.main }); commits.set(c, { tree: t, parents: [state.main], message: 'other' });
        const before = state.main; state.main = c;
        return res(200, { object: { sha: before } });
      }
      return res(200, { object: { sha: state.main } });
    }
    if (m === 'GET' && p.startsWith('/git/commits/')) return res(200, { tree: { sha: commits.get(p.split('/')[3])!.tree } });
    if (m === 'GET' && p.startsWith('/compare/')) {
      const [a, b] = p.slice(9).split('...'); const fa = filesOf(a), fb = filesOf(b);
      const names = [...new Set([...Object.keys(fa), ...Object.keys(fb)])].filter((k) => fa[k] !== fb[k]);
      return res(200, { files: names.map((filename) => ({ filename })) });
    }
    if (m === 'POST' && p === '/git/trees') {
      const files = { ...trees.get(body.base_tree)! };
      for (const e of body.tree) e.sha === null ? delete files[e.path] : (files[e.path] = e.content);
      const t = sha(files); trees.set(t, files); return res(201, { sha: t });
    }
    if (m === 'POST' && p === '/git/commits') {
      const c = sha(body); commits.set(c, { tree: body.tree, parents: body.parents, message: body.message });
      return res(201, { sha: c });
    }
    if (m === 'PATCH' && p === '/git/refs/heads/main') {
      if (!body.force && !isAncestor(state.main, body.sha)) return res(422, { message: 'Update is not a fast forward' });
      state.main = body.sha; return res(200, { object: { sha: body.sha } });
    }
    return res(404, {});
  }) as unknown as typeof fetch;
  return { fetchImpl, state, filesOf };
}

// ---- scenarios -------------------------------------------------------------------------
const out: Record<string, unknown> = {};
{ // 1: clean approve
  const gh = mockGitHub(); const head = gh.state.main;
  const r = await commitProposal(makeGh(gh.fetchImpl, 'test-pat', 'o', 'r'),
    [{ path: 'src/a.ts', content: 'export const a = 2;\n' }, { path: 'docs/x.md', content: null }, { path: 'src/new.ts', content: 'x\n' }],
    'Agent proposal: bump a (approved in /agents)', head);
  out.clean = { ...r, files: gh.filesOf(gh.state.main), calls: gh.state.calls };
}
{ // 2: main moved, unrelated file -> retried and fast-forwarded
  const gh = mockGitHub(); const head = gh.state.main; gh.state.raceOnce = true; gh.state.raceTouches = 'docs/other.md';
  out.raceUnrelated = await commitProposal(makeGh(gh.fetchImpl, 'test-pat', 'o', 'r'), [{ path: 'src/a.ts', content: 'v3\n' }], 'm', head);
  out.raceUnrelatedKeepsOther = gh.filesOf(gh.state.main)['docs/other.md'] === 'other change\n';
}
{ // 3: main moved and touched OUR file -> fail closed, nothing written
  const gh = mockGitHub(); const head = gh.state.main; gh.state.raceOnce = true; gh.state.raceTouches = 'src/a.ts';
  out.raceConflict = await commitProposal(makeGh(gh.fetchImpl, 'test-pat', 'o', 'r'), [{ path: 'src/a.ts', content: 'v3\n' }], 'm', head);
  out.raceConflictMainUnchanged = gh.filesOf(gh.state.main)['src/a.ts'] === 'other change\n';
}
const c = out.clean as any;
const pass = c.ok && c.attempts === 1 && c.files['src/a.ts'] === 'export const a = 2;\n' && !('docs/x.md' in c.files) && c.files['src/new.ts'] === 'x\n'
  && (out.raceUnrelated as any).ok && (out.raceUnrelated as any).attempts === 2 && out.raceUnrelatedKeepsOther
  && (out.raceConflict as any).ok === false && out.raceConflictMainUnchanged;
console.log(JSON.stringify({ ...out, pass }, null, 2));
if (!pass) process.exit(1);
