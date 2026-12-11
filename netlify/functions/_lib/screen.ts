// R5 diff screening for proposals (docs/08 §5.8 and AC1.5, ADR 0005). Owner: agent-console-engineer.
// Runs on the FULL new content of every created or updated file, when a proposal is stored and again at Approve.
// It is defence in depth, not a parser: the real gates are the deny list, the human diff review, the build's tests
// and secret scan, and the CSP.
//
// Zones: strict = `tests/**` and `src/**` (src/app/api/** is denied anyway) -> a hit BLOCKS the proposal.
//        review = everything else allowed (`docs/**`, `public/locales/**`) -> a hit is a FLAG the owner must acknowledge.
// Always blocked, in every zone: broken text (lone surrogates, NUL, control characters) and key-like strings with a
// token tail (the repo is public, so a real key in docs/ is as bad as in src/). Bare prefixes are only flagged/blocked
// by zone like the other rules.

export interface ScreenHit {
  path: string;
  line: number;
  rule: string;
}
export interface ScreenResult {
  blocked: ScreenHit[];
  flags: ScreenHit[];
}

const MAX_HITS = 500;

// Zero-width and bidi controls removed from the matching copy (U+200B-U+200F, U+202A-U+202E, U+2060-U+2064, U+2066-U+2069, U+FEFF).
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex -- the text gate rejects control characters
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

// Key prefixes are assembled from parts so this file never contains them literally: the source secret scan
// (scripts/scan-secrets.mjs, CN14) fails on the bare prefixes in netlify/functions/**.
const KEY_PREFIXES = [
  ['sk', 'ant', ''].join('-'),
  ['github', 'pat', ''].join('_'),
  ['ghp', ''].join('_'),
  ['sb', 'secret', ''].join('_'),
  ['sb', 'publishable', ''].join('_'),
  ['GOCSPX', ''].join('-'),
];
const KEY_ALT = KEY_PREFIXES.join('|'); // '-' and '_' are literal outside a character class
const KEY_PREFIX = new RegExp(`(${KEY_ALT})`);
const KEY_WITH_TAIL = new RegExp(`(${KEY_ALT})[A-Za-z0-9_-]{20,}`);

const RULES: ReadonlyArray<{ rule: string; re: RegExp }> = [
  { rule: 'env_access', re: /process\.env|Netlify\.env|import\.meta\.env|Deno\.env/ },
  {
    rule: 'network',
    re: /\bfetch\b|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|new\s+(?:Shared)?Worker\s*\(/,
  },
  { rule: 'indirect_access', re: /\b(?:globalThis|window|self)\s*\[|Reflect\.get\s*\(/ },
  // import(): only a plain relative string literal closed on the same line is allowed (`import('./y.ts')`).
  // Anything else blocks: a variable, `'../api/' + x`, a template literal (with or without `${}`), escapes,
  // or an argument split across lines (fail closed; vera R3).
  {
    rule: 'dynamic_code',
    re: /\beval\s*\(|new\s+Function\s*\(|\bset(?:Timeout|Interval)\s*\(\s*['"`]|\bimport\s*\(\s*(?!(['"])\.{1,2}\/(?:(?!\1)[^\\\r\n$])*\1\s*[,)])/,
  },
  {
    rule: 'supabase_or_session',
    re: /supabase|createClient|document\.cookie|(?:local|session)Storage[\s\S]{0,60}?['"`]sb-/,
  },
  {
    rule: 'html_injection',
    re: /dangerouslySetInnerHTML|\.innerHTML\s*=|\.outerHTML\s*=|insertAdjacentHTML|document\.write/,
  },
  // docs/08 M1: the Supabase session key (src/app/api/auth.ts `storageKey`) and the two clients that carry the
  // owner's token. The console UI itself (src/agents/**) is deny-listed, so no proposal ever needs these.
  { rule: 'session_key', re: /mise\.auth/i },
  {
    rule: 'console_client_import',
    re: /['"`][^'"`]*\bapi\/(?:agents|auth)(?:\.m?[jt]sx?)?['"`]|\bimport\s*\(\s*`[^`]*\$\{/,
  },
  { rule: 'key_like_string', re: KEY_PREFIX },
];
const NAME_RULES = RULES.filter(
  (r) =>
    r.rule === 'env_access' ||
    r.rule === 'network' ||
    r.rule === 'session_key' ||
    r.rule === 'console_client_import',
);

export function zoneOf(path: string): 'strict' | 'review' {
  const p = path.toLowerCase();
  return p.startsWith('tests/') || p.startsWith('src/') ? 'strict' : 'review';
}

/** Join string literals split with `+` (`'fe' + 'tch'` -> `'fetch'`), so rebuilt names are found. */
function joinConcats(line: string): string {
  return line.replace(/(['"`])\s*\+\s*\1/g, '');
}

/** Screen one file's full new content. */
export function screenFile(path: string, content: string): ScreenResult {
  const blocked: ScreenHit[] = [];
  const flags: ScreenHit[] = [];
  const zone = zoneOf(path);
  const push = (list: ScreenHit[], line: number, rule: string) => {
    if (list.length < MAX_HITS && !list.some((h) => h.line === line && h.rule === rule)) list.push({ path, line, rule });
  };

  const lines = content.split('\n');
  lines.forEach((raw, i) => {
    const line = i + 1;
    if (LONE_SURROGATE.test(raw)) push(blocked, line, 'not_utf8');
    if (CONTROL.test(raw.replace(/\r$/, ''))) push(blocked, line, 'control_char');
    if (BIDI.test(raw)) push(flags, line, 'bidi_control');
    const norm = raw.normalize('NFKC').replace(INVISIBLE, '');
    if (KEY_WITH_TAIL.test(norm)) push(blocked, line, 'key_with_token');
    const joined = joinConcats(norm);
    for (const { rule, re } of RULES) {
      if (re.test(norm)) push(zone === 'strict' ? blocked : flags, line, rule);
    }
    if (joined !== norm) {
      for (const { re } of NAME_RULES) {
        if (re.test(joined) && !re.test(norm)) push(zone === 'strict' ? blocked : flags, line, 'indirect_access');
      }
    }
  });
  return { blocked, flags };
}

/** Screen every created or updated file of a proposal. Deletes have no content to screen. */
export function screenFiles(files: ReadonlyArray<{ path: string; content: string | null }>): ScreenResult {
  const out: ScreenResult = { blocked: [], flags: [] };
  for (const f of files) {
    if (f.content === null) continue;
    const r = screenFile(f.path, f.content);
    out.blocked.push(...r.blocked);
    out.flags.push(...r.flags);
  }
  out.blocked.splice(MAX_HITS);
  out.flags.splice(MAX_HITS);
  return out;
}
