// Approve -> ONE atomic commit on main with the GitHub Git Data API (D2, D3), using only the fine-grained
// PAT's Contents read/write permission. Follows the canonical Approve flow in docs/08 §AC (steps 5-7),
// docs/decisions.md "Approve flow" and ADR 0005 (docs.github.com/en/rest/git, retrieved 2026-12-10):
//   GET   /repos/{o}/{r}/git/ref/heads/main           -> head; head !== expectedBaseSha -> "stale" (no rebuild)
//   GET   /repos/{o}/{r}/git/commits/{head}           -> base tree sha
//   POST  /repos/{o}/{r}/git/blobs  {content: base64, encoding: 'base64'}   per created/updated file
//   POST  /repos/{o}/{r}/git/trees  {base_tree, tree[]}    deletes = {sha: null}
//   POST  /repos/{o}/{r}/git/commits {message, tree, parents:[head]}  -> record pendingCommitSha first
//   PATCH /repos/{o}/{r}/git/refs/heads/main {sha, force:false}     -> fast-forward only
// STALE RULE: if main moved (before the commit, or a 422 "not a fast forward" on the PATCH) the proposal is
// marked "stale" ("main moved: re-run the agent"). No rebuild on the new head, no retry, never a second PATCH.
// Result unknown (timeout/5xx on PATCH): re-read the ref: = pendingCommitSha -> committed; = head -> pending; else stale.
// Runs against an in-memory mock of those endpoints (no network, no token).
// Run: node knowledge/_harness/run-all.cjs 01-approve
import { createHash } from 'node:crypto';

type FileChange = { path: string; content: string | null };   // null = delete
type Gh = (method: string, path: string, body?: unknown) => Promise<{ status: number; json: any }>;
type Outcome =
  | { status: 'committed'; commitSha: string }
  | { status: 'stale'; why: string }
  | { status: 'pending'; why: string };                        // safe to try Approve again

export function makeGh(fetchImpl: typeof fetch, token: string, owner: string, repo: string): Gh {
  return async (method, path, body) => {
    try {
      const r = await fetchImpl(`https://api.github.com/repos/${owner}/${repo}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    } catch { return { status: 0, json: null }; }              // network error / timeout = result unknown
  };
}

export async function approve(gh: Gh, files: FileChange[], message: string, expectedBaseSha: string,
  record: { pendingCommitSha?: string } = {}): Promise<Outcome> {
  // step 5: main must still be exactly the sha the owner reviewed the diff against
  const ref = await gh('GET', '/git/ref/heads/main');
  if (ref.status !== 200) return { status: 'pending', why: `ref ${ref.status}` };
  const head: string = ref.json.object.sha;
  if (head !== expectedBaseSha) return { status: 'stale', why: 'main moved: re-run the agent' };
  // step 6: build blobs -> tree -> commit on that head
  const commit = await gh('GET', `/git/commits/${head}`);
  const entries = [];
  for (const f of files) {
    if (f.content === null) { entries.push({ path: f.path, mode: '100644', type: 'blob', sha: null }); continue; }
    const blob = await gh('POST', '/git/blobs', { content: Buffer.from(f.content, 'utf8').toString('base64'), encoding: 'base64' });
    if (blob.status !== 201) return { status: 'pending', why: `blob ${blob.status}` };
    entries.push({ path: f.path, mode: '100644', type: 'blob', sha: blob.json.sha });
  }
  const tree = await gh('POST', '/git/trees', { base_tree: commit.json.tree.sha, tree: entries });
  if (tree.status !== 201) return { status: 'pending', why: `tree ${tree.status}` };
  const created = await gh('POST', '/git/commits', { message, tree: tree.json.sha, parents: [head] });
  if (created.status !== 201) return { status: 'pending', why: `commit ${created.status}` };
  record.pendingCommitSha = created.json.sha;                   // CAS into the proposal BEFORE the ref update
  // step 7: one PATCH, fast-forward only. The literal false: no code path sets true.
  const upd = await gh('PATCH', '/git/refs/heads/main', { sha: created.json.sha, force: false });
  if (upd.status === 200) return { status: 'committed', commitSha: created.json.sha };
  if (upd.status === 422) return { status: 'stale', why: 'main moved: re-run the agent' };   // no retry
  if (upd.status === 401 || upd.status === 403 || upd.status === 429) return { status: 'pending', why: `github ${upd.status}` };
  // result unknown: reconcile by reading the ref, never a second PATCH
  const again = await gh('GET', '/git/ref/heads/main');
  const now = again.json?.object?.sha;
  if (now === record.pendingCommitSha) return { status: 'committed', commitSha: now };
  if (now === head) return { status: 'pending', why: 'try_again' };
  return { status: 'stale', why: 'main moved: re-run the agent' };
}

// ---- in-memory mock of the Git Data endpoints -------------------------------------------
function mockGitHub() {
  const sha = (o: unknown) => createHash('sha1').update(JSON.stringify(o)).digest('hex');
  const blobs = new Map<string, string>();
  const trees = new Map<string, Record<string, string>>();       // tree sha -> {path: content}
  const commits = new Map<string, { tree: string; parents: string[]; message: string }>();
  const t0 = { 'src/a.ts': 'export const a = 1;\n', 'docs/x.md': '# x\n' };
  const tree0 = sha(t0); trees.set(tree0, t0);
  const c0 = sha({ tree0 }); commits.set(c0, { tree: tree0, parents: [], message: 'init' });
  const state = { main: c0, calls: [] as string[], patches: [] as any[],
    pushBeforePatch: false, patchTimesOutButApplies: false };
  const isAncestor = (anc: string, desc: string): boolean =>
    anc === desc || (commits.get(desc)?.parents ?? []).some((p) => isAncestor(anc, p));
  const filesOf = (c: string) => trees.get(commits.get(c)!.tree)!;
  const otherPush = () => {
    const files = { ...filesOf(state.main), 'docs/other.md': 'other change\n' };
    const t = sha(files); trees.set(t, files);
    const c = sha({ t, p: state.main }); commits.set(c, { tree: t, parents: [state.main], message: 'other' });
    state.main = c;
  };

  const fetchImpl = (async (url: string, init: RequestInit) => {
    const p = new URL(url).pathname.replace('/repos/o/r', ''); const m = init.method!;
    state.calls.push(`${m} ${p.split('/').slice(0, 3).join('/')}`);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const res = (status: number, json: unknown) => new Response(JSON.stringify(json), { status });
    if ((init.headers as any).authorization !== 'Bearer test-pat') return res(401, {});
    if (m === 'GET' && p === '/git/ref/heads/main') return res(200, { object: { sha: state.main } });
    if (m === 'GET' && p.startsWith('/git/commits/')) return res(200, { tree: { sha: commits.get(p.split('/')[3])!.tree } });
    if (m === 'POST' && p === '/git/blobs') {
      const text = Buffer.from(body.content, 'base64').toString('utf8'); const b = sha(text);
      blobs.set(b, text); return res(201, { sha: b });
    }
    if (m === 'POST' && p === '/git/trees') {
      const files = { ...trees.get(body.base_tree)! };
      for (const e of body.tree) e.sha === null ? delete files[e.path] : (files[e.path] = blobs.get(e.sha)!);
      const t = sha(files); trees.set(t, files); return res(201, { sha: t });
    }
    if (m === 'POST' && p === '/git/commits') {
      const c = sha(body); commits.set(c, { tree: body.tree, parents: body.parents, message: body.message });
      if (state.pushBeforePatch) { state.pushBeforePatch = false; otherPush(); }   // someone pushes mid-Approve
      return res(201, { sha: c });
    }
    if (m === 'PATCH' && p === '/git/refs/heads/main') {
      state.patches.push(body);
      if (!body.force && !isAncestor(state.main, body.sha)) return res(422, { message: 'Update is not a fast forward' });
      state.main = body.sha;
      if (state.patchTimesOutButApplies) throw new Error('timeout');                // applied, but we never hear back
      return res(200, { object: { sha: body.sha } });
    }
    return res(404, {});
  }) as unknown as typeof fetch;
  return { fetchImpl, state, filesOf };
}

// ---- scenarios -------------------------------------------------------------------------
const gh = (m: ReturnType<typeof mockGitHub>) => makeGh(m.fetchImpl, 'test-pat', 'o', 'r');
const out: Record<string, any> = {};
const allPatches: any[] = [];
{ // 1: clean approve -> one commit with update, delete and create
  const m = mockGitHub(); const base = m.state.main;
  const r = await approve(gh(m), [{ path: 'src/a.ts', content: 'export const a = 2;\n' }, { path: 'docs/x.md', content: null },
    { path: 'src/new.ts', content: 'xin chào\n' }], 'agent(frontend-engineer): bump a [proposal p1]', base);
  allPatches.push(...m.state.patches);
  out.clean = { ...r, files: m.filesOf(m.state.main), patches: m.state.patches.length };
}
{ // 2: main moved before Approve -> stale; GitHub sees only GET ref (CN45)
  const m = mockGitHub(); const base = m.state.main;
  const r = await approve(gh(m), [{ path: 'src/a.ts', content: 'v3\n' }], 'm', '0'.repeat(40));
  out.movedBefore = { ...r, calls: m.state.calls, mainUnchanged: m.state.main === base };
}
{ // 3: someone pushes between our commit and the PATCH -> 422 -> stale, exactly one PATCH (CN47)
  const m = mockGitHub(); const base = m.state.main; m.state.pushBeforePatch = true;
  const r = await approve(gh(m), [{ path: 'src/a.ts', content: 'v3\n' }], 'm', base);
  allPatches.push(...m.state.patches);
  out.race422 = { ...r, patches: m.state.patches.length, otherKept: m.filesOf(m.state.main)['docs/other.md'] === 'other change\n',
    oursNotOnMain: m.filesOf(m.state.main)['src/a.ts'] === 'export const a = 1;\n' };
}
{ // 4: PATCH applied but the response is lost -> reconcile by re-reading the ref -> committed (CN48)
  const m = mockGitHub(); const base = m.state.main; m.state.patchTimesOutButApplies = true;
  const rec: { pendingCommitSha?: string } = {};
  const r = await approve(gh(m), [{ path: 'src/a.ts', content: 'v4\n' }], 'm', base, rec);
  allPatches.push(...m.state.patches);
  out.unknownResult = { ...r, patches: m.state.patches.length, matchesPending: r.status === 'committed' && r.commitSha === rec.pendingCommitSha };
}
const allPatchesForceFalse = allPatches.length === 3 && allPatches.every((b) => b.force === false);
const pass = out.clean.status === 'committed' && out.clean.patches === 1
  && out.clean.files['src/a.ts'] === 'export const a = 2;\n' && !('docs/x.md' in out.clean.files) && out.clean.files['src/new.ts'] === 'xin chào\n'
  && out.movedBefore.status === 'stale' && out.movedBefore.mainUnchanged
  && JSON.stringify(out.movedBefore.calls) === JSON.stringify(['GET /git/ref'])
  && out.race422.status === 'stale' && out.race422.patches === 1 && out.race422.otherKept && out.race422.oursNotOnMain
  && out.unknownResult.status === 'committed' && out.unknownResult.patches === 1 && out.unknownResult.matchesPending
  && allPatchesForceFalse;
console.log(JSON.stringify({ ...out, pass }, null, 2));
if (!pass) process.exit(1);
