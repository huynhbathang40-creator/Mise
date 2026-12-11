// Test harness for the Agent Console Functions (not a test file). Owner: agent-console-engineer.
// - In-memory CAS stores (etag per write, onlyIfNew / onlyIfMatch, list by prefix).
// - A local ES256 key pair, a JWKS served through msw, and token minting with jose.
// - msw mocks for Supabase (JWKS, PostgREST profiles, /auth/v1/user), GitHub (a stateful Git Data mock, as in
//   knowledge example 01) and Anthropic (SSE scripts, as in knowledge example 02). Every request is recorded.
import { SignJWT, exportJWK, generateKeyPair } from 'jose';
import type { JWK } from 'jose';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { createHash } from 'node:crypto';
import { createAgentsIndex } from '../../../netlify/functions/_lib/agents.ts';
import type { ConsoleDeps } from '../../../netlify/functions/_lib/console.ts';
import type { ConsoleStore, ConsoleStoreName } from '../../../netlify/functions/_lib/console-store.ts';
import { createAgentClient } from '../../../netlify/functions/_lib/anthropic.ts';
import { createGh } from '../../../netlify/functions/_lib/github.ts';

export const SITE = 'https://mise.example';
export const SUPABASE = 'https://proj.supabase.co';
export const OWNER = '11111111-2222-4333-8444-555555555555';
export const OTHER = '99999999-2222-4333-8444-555555555555';

export const ENV: Record<string, string> = {
  URL: SITE,
  VITE_SUPABASE_URL: SUPABASE,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'publishable-test-key',
  AGENTS_OWNER_USER_ID: OWNER,
  GITHUB_TOKEN: 'test-pat',
  GITHUB_REPO: 'o/r',
  ANTHROPIC_AGENT_KEY: 'test-agent-key',
  AGENTS_DAILY_TOKEN_BUDGET: '300000',
};

export function setEnv(overrides: Record<string, string | undefined> = {}): void {
  for (const [k, v] of Object.entries({ ...ENV, ...overrides })) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

// ---------------------------------------------------------------- stores
export class MemoryStore implements ConsoleStore {
  data = new Map<string, { value: unknown; etag: string }>();
  writes = 0;
  #n = 0;
  async read(key: string) {
    const hit = this.data.get(key);
    return hit ? { value: structuredClone(hit.value), etag: hit.etag } : null;
  }
  async write(key: string, value: unknown, when: { onlyIfNew: true } | { onlyIfMatch: string }) {
    const hit = this.data.get(key);
    if ('onlyIfNew' in when ? hit !== undefined : hit?.etag !== when.onlyIfMatch) return false;
    this.writes++;
    this.data.set(key, { value: structuredClone(value), etag: `e${++this.#n}` });
    return true;
  }
  async list(prefix: string) {
    return [...this.data.keys()].filter((k) => k.startsWith(prefix));
  }
}

export function memoryStores(): Record<ConsoleStoreName, MemoryStore> {
  return {
    proposals: new MemoryStore(),
    chats: new MemoryStore(),
    jobs: new MemoryStore(),
    usage: new MemoryStore(),
    ratelimit: new MemoryStore(),
    budget: new MemoryStore(),
  };
}

// ---------------------------------------------------------------- agents index
export function testAgents() {
  const prompt = 'You are Wren, a test agent.\n\n## Before you answer\nRead the knowledge folder.';
  return createAgentsIndex({
    schema: 1,
    agents: [
      {
        name: 'ux-designer-applehig',
        description: 'Designs flows.',
        personality: 'You are Wren, a test agent.',
        modelAlias: 'sonnet',
        modelId: 'claude-sonnet-5-5',
        tools: ['Read'],
        skills: ['team-handoff'],
        prompt,
        prompt_sha: createHash('sha256').update(prompt).digest('hex'),
        promptTokensEstimate: 20,
        knowledge: [{ path: 'ux-designer-applehig/docs/hig.md', bytes: 40, sha256: 'x' }],
        knowledgeText: '<knowledge_file path="knowledge/ux-designer-applehig/docs/hig.md">\n# Apple HIG notes\n\nRetrieved 2026-12-10.\n</knowledge_file>',
      },
      {
        name: 'security-privacy-expert',
        description: 'Reviews security.',
        personality: 'You are Vera.',
        modelAlias: 'opus',
        modelId: 'claude-opus-5-5',
        tools: ['Read'],
        skills: [],
        prompt: 'You are Vera.\n\n## Before you answer\nx',
        prompt_sha: 'a'.repeat(64),
        promptTokensEstimate: 10,
        knowledge: [],
        knowledgeText: '',
      },
    ],
  });
}

// ---------------------------------------------------------------- recorder
export interface Recorded {
  method: string;
  url: string;
  body: unknown;
  headers: Record<string, string>;
}
export const calls: Recorded[] = [];
export const callsTo = (host: string) => calls.filter((c) => new URL(c.url).host === host);
export const anthropicCalls = () => callsTo('api.anthropic.com');
export const githubCalls = () => callsTo('api.github.com');
export const supabaseCalls = () => callsTo('proj.supabase.co');

async function record(request: Request): Promise<unknown> {
  let body: unknown = null;
  const text = await request.clone().text();
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  const headers: Record<string, string> = {};
  request.headers.forEach((v, k) => (headers[k] = v));
  calls.push({ method: request.method, url: request.url, body, headers });
  return body;
}

// ---------------------------------------------------------------- Supabase
let privateKey: CryptoKey;
let publicJwk: JWK;
export const supabase = {
  role: 'super_admin' as string | null,
  extraRows: 0,
  profilesStatus: 200,
  profilesDelayMs: 0,
  userStatus: 200,
  userId: OWNER,
  jwksStatus: 200,
};
export function resetSupabase(): void {
  Object.assign(supabase, { role: 'super_admin', extraRows: 0, profilesStatus: 200, profilesDelayMs: 0, userStatus: 200, userId: OWNER, jwksStatus: 200 });
}

export interface TokenOptions {
  sub?: string;
  iss?: string;
  aud?: string;
  role?: string;
  expSeconds?: number;
  amrAgeSeconds?: number | null;
  isAnonymous?: boolean;
  userMetadataRole?: string;
  key?: CryptoKey;
  alg?: string;
}

export async function token(o: TokenOptions = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const claims: Record<string, unknown> = { role: o.role ?? 'authenticated', is_anonymous: o.isAnonymous ?? false };
  if (o.amrAgeSeconds !== null) claims.amr = [{ method: 'password', timestamp: now - (o.amrAgeSeconds ?? 60) }];
  if (o.userMetadataRole) claims.user_metadata = { role: o.userMetadataRole };
  return new SignJWT(claims)
    .setProtectedHeader({ alg: o.alg ?? 'ES256', kid: 'test-kid' })
    .setSubject(o.sub ?? OWNER)
    .setIssuer(o.iss ?? `${SUPABASE}/auth/v1`)
    .setAudience(o.aud ?? 'authenticated')
    .setIssuedAt(now - 10)
    .setExpirationTime(now + (o.expSeconds ?? 3600))
    .sign(o.key ?? privateKey);
}

export async function otherKey(): Promise<CryptoKey> {
  return (await generateKeyPair('ES256')).privateKey;
}

// ---------------------------------------------------------------- GitHub (stateful Git Data mock)
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
export function gitBlobSha(text: string): string {
  const b = Buffer.from(text, 'utf8');
  return createHash('sha1').update(`blob ${b.length}\u0000`).update(b).digest('hex');
}
type Files = Record<string, { content: string; mode: string }>;
export const gh = {
  main: '',
  commits: new Map<string, { tree: string; parents: string[]; message: string }>(),
  trees: new Map<string, Files>(),
  blobs: new Map<string, string>(),
  patches: [] as Array<{ sha: string; force: boolean }>,
  pushBeforePatch: false,
  patchStatus: null as number | null,
  patchTimesOutButApplies: false,
  refStatus: 200,
};
export const INITIAL_FILES: Files = {
  'src/a.ts': { content: 'export const a = 1;\n', mode: '100644' },
  'docs/x.md': { content: '# x\n', mode: '100644' },
  'tests/run.sh': { content: '#!/bin/sh\n', mode: '100755' },
  'netlify/functions/x.mts': { content: 'export default 1;\n', mode: '100644' },
  '.env.local': { content: 'SECRET=1\n', mode: '100644' },
};
function putTree(files: Files): string {
  const t = sha1(JSON.stringify(files));
  gh.trees.set(t, files);
  for (const f of Object.values(files)) gh.blobs.set(gitBlobSha(f.content), f.content);
  return t;
}
export function resetGitHub(files: Files = INITIAL_FILES): void {
  gh.commits.clear();
  gh.trees.clear();
  gh.blobs.clear();
  gh.patches = [];
  gh.pushBeforePatch = false;
  gh.patchStatus = null;
  gh.patchTimesOutButApplies = false;
  gh.refStatus = 200;
  const t = putTree(files);
  const c = sha1(`root:${t}`);
  gh.commits.set(c, { tree: t, parents: [], message: 'init' });
  gh.main = c;
}
export const filesAtMain = (): Files => gh.trees.get(gh.commits.get(gh.main)!.tree)!;
export function otherPush(): void {
  const files = { ...filesAtMain(), 'docs/other.md': { content: 'other\n', mode: '100644' } };
  const t = putTree(files);
  const c = sha1(`other:${t}:${gh.main}`);
  gh.commits.set(c, { tree: t, parents: [gh.main], message: 'other' });
  gh.main = c;
}
const isAncestor = (anc: string, desc: string): boolean =>
  anc === desc || (gh.commits.get(desc)?.parents ?? []).some((p) => isAncestor(anc, p));

function treeListing(files: Files) {
  const entries: Array<{ path: string; mode: string; type: string; sha: string; size?: number }> = [];
  const dirs = new Set<string>();
  for (const [path, f] of Object.entries(files)) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
    entries.push({ path, mode: f.mode, type: 'blob', sha: gitBlobSha(f.content), size: Buffer.byteLength(f.content) });
  }
  for (const d of dirs) entries.push({ path: d, mode: '040000', type: 'tree', sha: sha1(`dir:${d}`) });
  return entries;
}

const GH = 'https://api.github.com/repos/o/r';
const githubHandlers = [
  http.all(`${GH}/*`, async ({ request }) => {
    const body = (await record(request)) as Record<string, unknown> | null;
    if (request.headers.get('authorization') !== 'Bearer test-pat') return HttpResponse.json({}, { status: 401 });
    const url = new URL(request.url);
    const p = url.pathname.replace('/repos/o/r', '');
    const m = request.method;
    if (m === 'GET' && p === '/git/ref/heads/main') {
      if (gh.refStatus !== 200) return HttpResponse.json({}, { status: gh.refStatus });
      return HttpResponse.json({ object: { sha: gh.main } });
    }
    if (m === 'GET' && p.startsWith('/git/commits/')) {
      const c = gh.commits.get(p.split('/')[3] as string);
      return c ? HttpResponse.json({ tree: { sha: c.tree } }) : HttpResponse.json({}, { status: 404 });
    }
    if (m === 'GET' && p.startsWith('/git/trees/')) {
      const files = gh.trees.get(p.split('/')[3] as string);
      return files ? HttpResponse.json({ tree: treeListing(files), truncated: false }) : HttpResponse.json({}, { status: 404 });
    }
    if (m === 'GET' && p.startsWith('/git/blobs/')) {
      const text = gh.blobs.get(p.split('/')[3] as string);
      return text === undefined
        ? HttpResponse.json({}, { status: 404 })
        : HttpResponse.json({ content: Buffer.from(text).toString('base64'), encoding: 'base64' });
    }
    if (m === 'POST' && p === '/git/blobs') {
      const text = Buffer.from(String(body?.content), 'base64').toString('utf8');
      const s = gitBlobSha(text);
      gh.blobs.set(s, text);
      return HttpResponse.json({ sha: s }, { status: 201 });
    }
    if (m === 'POST' && p === '/git/trees') {
      const files: Files = { ...gh.trees.get(String(body?.base_tree))! };
      for (const e of body?.tree as Array<{ path: string; sha: string | null; mode: string }>) {
        if (e.sha === null) delete files[e.path];
        else files[e.path] = { content: gh.blobs.get(e.sha)!, mode: e.mode };
      }
      return HttpResponse.json({ sha: putTree(files) }, { status: 201 });
    }
    if (m === 'POST' && p === '/git/commits') {
      const c = sha1(JSON.stringify(body));
      gh.commits.set(c, { tree: String(body?.tree), parents: body?.parents as string[], message: String(body?.message) });
      if (gh.pushBeforePatch) {
        gh.pushBeforePatch = false;
        otherPush();
      }
      return HttpResponse.json({ sha: c }, { status: 201 });
    }
    if (m === 'PATCH' && p === '/git/refs/heads/main') {
      gh.patches.push(body as { sha: string; force: boolean });
      if (gh.patchStatus !== null) return HttpResponse.json({}, { status: gh.patchStatus });
      if (!body?.force && !isAncestor(gh.main, String(body?.sha))) return HttpResponse.json({ message: 'not a fast forward' }, { status: 422 });
      gh.main = String(body?.sha);
      if (gh.patchTimesOutButApplies) return HttpResponse.error();
      return HttpResponse.json({ object: { sha: gh.main } });
    }
    return HttpResponse.json({}, { status: 404 });
  }),
];

// ---------------------------------------------------------------- Anthropic (SSE scripts)
export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown };
export interface Script {
  content: Block[];
  stop_reason: 'end_turn' | 'tool_use' | 'refusal' | 'max_tokens';
  usage?: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number };
  status?: number;
}
export const anthropicScripts: Script[] = [];

function sse(model: string, s: Script): string {
  const ev = (e: string, d: unknown) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`;
  const u = s.usage ?? { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 };
  let out = ev('message_start', {
    type: 'message_start',
    message: { id: 'msg_1', type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { ...u, output_tokens: 1 } },
  });
  s.content.forEach((b, index) => {
    if (b.type === 'text') {
      out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'text', text: '' } });
      out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'text_delta', text: b.text } });
    } else {
      out += ev('content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
      out += ev('content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
    }
    out += ev('content_block_stop', { type: 'content_block_stop', index });
  });
  out += ev('message_delta', { type: 'message_delta', delta: { stop_reason: s.stop_reason, stop_sequence: null, stop_details: null }, usage: { output_tokens: u.output_tokens } });
  out += ev('message_stop', { type: 'message_stop' });
  return out;
}

const anthropicHandlers = [
  http.post('https://api.anthropic.com/v1/messages', async ({ request }) => {
    const body = (await record(request)) as { model: string };
    const script = anthropicScripts.shift() ?? { content: [{ type: 'text', text: 'ok' }], stop_reason: 'end_turn' };
    if (script.status) return HttpResponse.json({ type: 'error', error: { type: 'overloaded_error', message: 'x' } }, { status: script.status });
    return new HttpResponse(sse(body.model, script), { headers: { 'content-type': 'text/event-stream' } });
  }),
];

// ---------------------------------------------------------------- Supabase handlers
const supabaseHandlers = [
  http.get(`${SUPABASE}/auth/v1/.well-known/jwks.json`, async ({ request }) => {
    await record(request);
    if (supabase.jwksStatus !== 200) return HttpResponse.json({}, { status: supabase.jwksStatus });
    return HttpResponse.json({ keys: [publicJwk] });
  }),
  http.get(`${SUPABASE}/rest/v1/profiles`, async ({ request }) => {
    await record(request);
    if (supabase.profilesDelayMs > 0) await new Promise((r) => setTimeout(r, supabase.profilesDelayMs));
    if (supabase.profilesStatus !== 200) return HttpResponse.json({}, { status: supabase.profilesStatus });
    const id = new URL(request.url).searchParams.get('id')?.replace(/^eq\./, '');
    if (request.headers.get('apikey') !== 'publishable-test-key') return HttpResponse.json({}, { status: 401 });
    const rows = supabase.role === null ? [] : [{ id, role: supabase.role }];
    for (let i = 0; i < supabase.extraRows; i++) rows.push({ id, role: 'super_admin' });
    return HttpResponse.json(rows);
  }),
  http.get(`${SUPABASE}/auth/v1/user`, async ({ request }) => {
    await record(request);
    if (supabase.userStatus !== 200) return HttpResponse.json({ error_code: 'session_not_found' }, { status: supabase.userStatus });
    return HttpResponse.json({ id: supabase.userId });
  }),
];

export const server = setupServer(...supabaseHandlers, ...githubHandlers, ...anthropicHandlers);

export async function startMocks(): Promise<void> {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'test-kid', alg: 'ES256', use: 'sig' };
  server.listen({ onUnhandledFrame: 'error' });
}

export function resetAll(): void {
  calls.length = 0;
  anthropicScripts.length = 0;
  resetSupabase();
  resetGitHub();
  setEnv();
}

// ---------------------------------------------------------------- deps and requests
export function testDeps(stores = memoryStores(), extra: Partial<ConsoleDeps> = {}): ConsoleDeps & { stores: ReturnType<typeof memoryStores> } {
  return {
    stores,
    agents: testAgents(),
    github: () => createGh(),
    anthropic: () => createAgentClient(),
    now: () => new Date(),
    startBackground: async () => true,
    ...extra,
  } as ConsoleDeps & { stores: ReturnType<typeof memoryStores> };
}

export interface ReqOptions {
  method?: string;
  token?: string | null;
  origin?: string | null;
  contentType?: string | null;
  body?: unknown;
  rawBody?: string;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

export function req(path: string, o: ReqOptions = {}): Request {
  const method = o.method ?? 'GET';
  const headers = new Headers(o.headers ?? {});
  if (o.token) headers.set('authorization', `Bearer ${o.token}`);
  const isWrite = method !== 'GET';
  if (isWrite && o.origin !== null) headers.set('origin', o.origin ?? SITE);
  if (isWrite && o.contentType !== null) headers.set('content-type', o.contentType ?? 'application/json');
  const body = o.rawBody ?? (o.body === undefined ? (isWrite ? '{}' : undefined) : JSON.stringify(o.body));
  return new Request(`${SITE}${path}`, { method, headers, body, ...(o.signal ? { signal: o.signal } : {}) });
}

/** Read an SSE response into events. */
export async function readEvents(res: Response): Promise<Array<{ event: string; data: Record<string, unknown> }>> {
  const text = await res.text();
  return text
    .split('\n\n')
    .filter(Boolean)
    .map((block) => {
      const event = /^event: (.*)$/m.exec(block)?.[1] ?? '';
      const data = JSON.parse(/^data: (.*)$/m.exec(block)?.[1] ?? '{}') as Record<string, unknown>;
      return { event, data };
    });
}

/** Store a valid pending proposal directly (for Approve tests). */
export async function seedProposal(
  stores: ReturnType<typeof memoryStores>,
  files: Array<{ path: string; action: 'create' | 'update' | 'delete'; content: string | null }>,
  extra: Record<string, unknown> = {},
): Promise<{ id: string; baseSha: string }> {
  const id = createHash('sha256').update(JSON.stringify(files) + Math.random()).digest('base64url').slice(0, 22);
  const record = {
    id,
    status: 'pending',
    source: { kind: 'chat', id: 'sess' },
    agent: 'ux-designer-applehig',
    modelId: 'claude-sonnet-5-5',
    title: 'Fix the label',
    rationale: 'Because.',
    baseSha: gh.main,
    files: files.map((f) => ({
      ...f,
      bytes: f.content === null ? 0 : Buffer.byteLength(f.content),
      sha256: f.content === null ? null : createHash('sha256').update(f.content).digest('hex'),
    })),
    screening: { blocked: [], flags: [] },
    usage: { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    createdAt: new Date().toISOString(),
    createdBy: OWNER,
    ...extra,
  };
  await stores.proposals.write(id, record, { onlyIfNew: true });
  return { id, baseSha: gh.main };
}
