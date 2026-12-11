// Path rules for the Agent Console (ADR 0005, docs/08 §5.8, skill agent-safety). Owner: agent-console-engineer.
// ONE module, called when `propose_change` stores a proposal AND again at Approve. It lives under `netlify/**`, which
// is itself deny-listed, so no agent can loosen it from the console.
//
// Order: normalise-check (reject, never "fix") -> deny (case-insensitive, always wins) -> allow. One bad path rejects the
// whole proposal; deletes are checked exactly like writes.

export const ALLOW: readonly string[] = ['src/**', 'tests/**', 'docs/**', 'public/locales/**'];

export const DENY: readonly string[] = [
  // self-modification: prompts, skills, knowledge and what agents are told to trust
  '.claude/**',
  'CLAUDE.md',
  'knowledge/**',
  'docs/decisions.md',
  // Functions, headers/CSP, CI, build
  'netlify/**',
  'netlify.toml',
  '.github/**',
  'scripts/**',
  'vite.config.*',
  // dependencies
  'package.json',
  'package-lock.json',
  // secrets, tooling
  '**/.env*',
  '**/*.pem',
  '.git/**',
  '**/node_modules/**',
  // what leaves the browser (interview 04 G4)
  'src/contracts/**',
  'src/insights/payload/**',
  'src/app/api/**',
  // console UI: a changed UI could call Approve with the owner's session (ADR 0005)
  'src/agents/**',
  // service worker source (pinned in Phase B, build contract §3)
  'src/sw/**',
  // profiles migration + RLS (D17)
  'supabase/**',
  // Netlify control files
  '**/_headers',
  '**/_redirects',
  // HTML entries
  'index.html',
  'agents.html',
  'account.html',
  // vendored packages (build contract §7: the SheetJS tarball)
  'vendor/**',
];

/** `read_file` / `list_files` / `search` may read everything except these (docs/08 §5.8 last bullet). */
export const READ_DENY: readonly string[] = ['**/.env*', '**/*.pem', '.git/**'];

export type PathRule =
  | 'empty'
  | 'too_long'
  | 'control_char'
  | 'backslash'
  | 'absolute'
  | 'dot_segment'
  | 'empty_segment'
  | 'trailing_space_or_dot'
  | 'not_nfc'
  | 'denied'
  | 'not_allowed';

const MAX_PATH = 300;

/** Glob -> RegExp, case-insensitive. `**` spans segments (and may be empty), `*` stays inside one segment. */
function globToRegExp(glob: string): RegExp {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === '*' && glob[i + 1] === '*') {
      const slashAfter = glob[i + 2] === '/';
      if (slashAfter) {
        re += '(?:.*/)?'; // `**/` = zero or more whole segments
        i += 2;
      } else {
        re += '.*';
        i += 1;
      }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`, 'i');
}

const compile = (list: readonly string[]) => list.map((g) => ({ glob: g, re: globToRegExp(g) }));
const ALLOW_RE = compile(ALLOW);
const DENY_RE = compile(DENY);
const READ_DENY_RE = compile(READ_DENY);

/** Syntax checks shared by writes and reads. Returns the first broken rule, or null. */
export function syntaxRule(p: string): PathRule | null {
  if (p.length === 0) return 'empty';
  if (p.length > MAX_PATH) return 'too_long';
  // eslint-disable-next-line no-control-regex -- rejecting control characters is the point
  if (/[\u0000-\u001f\u007f-\u009f]/.test(p)) return 'control_char';
  if (p.includes('\\')) return 'backslash';
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return 'absolute';
  const segs = p.split('/');
  if (segs.some((s) => s === '.' || s === '..')) return 'dot_segment';
  if (segs.some((s) => s === '')) return 'empty_segment';
  if (segs.some((s) => /[ .]$/.test(s))) return 'trailing_space_or_dot';
  if (p.normalize('NFC') !== p) return 'not_nfc';
  return null;
}

/** Which deny pattern matches (case-insensitive), or null. Folder patterns (`x/**`) cover everything below. */
export function deniedBy(p: string): string | null {
  const hit = DENY_RE.find(({ re }) => re.test(p));
  return hit ? hit.glob : null;
}

/** Write check for one path (create, update or delete). */
export function checkWritePath(p: string): { ok: true } | { ok: false; rule: PathRule; pattern?: string } {
  const syntax = syntaxRule(p);
  if (syntax) return { ok: false, rule: syntax };
  const deny = deniedBy(p);
  if (deny) return { ok: false, rule: 'denied', pattern: deny };
  if (!ALLOW_RE.some(({ re }) => re.test(p))) return { ok: false, rule: 'not_allowed' };
  return { ok: true };
}

export interface PathProblem {
  path: string;
  rule: PathRule;
  pattern?: string;
}

/** Whole-proposal check: every path must pass, or the proposal is rejected as a whole. */
export function checkWritePaths(paths: readonly string[]): { ok: true } | { ok: false; problems: PathProblem[] } {
  const problems: PathProblem[] = [];
  for (const p of paths) {
    const r = checkWritePath(p);
    if (!r.ok) problems.push(r.pattern ? { path: p, rule: r.rule, pattern: r.pattern } : { path: p, rule: r.rule });
  }
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

/** Read check for the agent read tools. `dir` may be '' (repo root). */
export function checkReadPath(p: string, opts: { allowRoot?: boolean } = {}): { ok: true } | { ok: false; rule: PathRule } {
  if (p === '' && opts.allowRoot) return { ok: true };
  const syntax = syntaxRule(p);
  if (syntax) return { ok: false, rule: syntax };
  if (READ_DENY_RE.some(({ re }) => re.test(p))) return { ok: false, rule: 'denied' };
  return { ok: true };
}

/** For filtering tree listings: true when the read tools may show this path. */
export function isReadable(p: string): boolean {
  return checkReadPath(p).ok;
}
