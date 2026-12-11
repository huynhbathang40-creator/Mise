// Server-side allow/deny path lists for Agent Console proposals (decision D3, ADR 0005, docs/08 §5.8; OWASP
// "LLM Prompt Injection Prevention": least privilege + human-in-the-loop). Deny wins over allow,
// paths are normalised BEFORE matching, and anything odd is rejected rather than "fixed".
// Run: node knowledge/security-privacy-expert/examples/02-path-guard.mjs
import picomatch from 'picomatch';
import path from 'node:path';

// Canonical lists: .claude/skills/agent-safety/SKILL.md and docs/08 (keep all three in sync).
export const ALLOW = ['src/**', 'tests/**', 'docs/**', 'public/locales/**'];
export const DENY = [
  '.claude/**', 'CLAUDE.md',            // agents never edit their own prompts/permissions
  'knowledge/**',                       // ...nor the knowledge they are told to trust over memory
  'docs/decisions.md',                  // the owner's decisions override everything
  'netlify/**', 'netlify.toml',         // Functions (incl. the Approve gate), headers/CSP
  '.github/**', 'package.json', 'package-lock.json', 'scripts/**', 'vite.config.*',
  '**/.env*', '**/*.pem', '.git/**', '**/node_modules/**',
  // added 2026-12-11 (VS1, ADR 0005):
  'src/contracts/**',                   // G4: payload schema shared by browser and Function
  'src/insights/payload/**',            // G4: PII masking and small-cell suppression
  'src/app/api/**',                     // G4: the only fetch() code, incl. the Supabase client (D17)
  'src/agents/**',                      // console UI could call Approve with the owner's session
  'src/sw/**',                          // service worker source (path pinned in Phase B)
  'supabase/**',                        // profiles migration + RLS (D17)
  '**/_headers', '**/_redirects',       // Netlify control files: a second CSP or a new proxy rule
  'index.html', 'agents.html',          // HTML entries
];
const opts = { dot: true, nocase: false };
const allow = picomatch(ALLOW, opts);
const deny = picomatch(DENY, { ...opts, nocase: true }); // deny is case-insensitive (macOS/Windows clones)

export function checkPath(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 300) return { ok: false, why: 'empty or too long' };
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return { ok: false, why: 'control char or backslash' };
  if (raw.normalize('NFC') !== raw) return { ok: false, why: 'not NFC' };
  if (raw.startsWith('/') || /^[a-zA-Z]:/.test(raw)) return { ok: false, why: 'absolute path' };
  const norm = path.posix.normalize(raw);
  if (norm !== raw) return { ok: false, why: `not canonical (${norm})` };
  if (norm === '..' || norm.startsWith('../') || norm.split('/').includes('..')) return { ok: false, why: 'traversal' };
  if (deny(norm)) return { ok: false, why: 'denied' };
  if (!allow(norm)) return { ok: false, why: 'not on allow list' };
  return { ok: true };
}

/** A proposal is accepted only if EVERY file passes; one bad path rejects the whole commit. */
export function checkProposal(files) {
  const results = files.map((f) => ({ path: f.path, ...checkPath(f.path) }));
  return { ok: results.every((r) => r.ok) && files.length > 0 && files.length <= 20, results };
}

const cases = {
  'src/features/health/score.ts': true,
  'docs/03-chart-selection.md': true,
  'docs/decisions.md': false,
  'knowledge/bi-expert/docs/dax-reference.md': false,
  'public/locales/vi.json': true,
  'netlify/functions/insights.mts': false,         // Functions change only via Claude Code
  '.claude/agents/orchestrator.md': false,
  '.CLAUDE/agents/orchestrator.md': false,        // case trick
  'CLAUDE.md': false,
  'src/../.claude/agents/x.md': false,             // traversal
  './src/app.ts': false,                           // non-canonical
  'src//app.ts': false,
  '/etc/passwd': false,
  'src\\..\\.github\\workflows\\x.yml': false,     // backslashes
  '.github/workflows/deploy.yml': false,
  'netlify.toml': false,
  'src/.env.local': false,
  'netlify/functions/agents-approve.mts': false,   // the gate cannot edit itself
  'public/sw.js': false,                           // not on the allow list
  'package.json': false,
  // VS1 / ADR 0005 additions (the docs/08 §5.8 check list)
  'src/contracts/x.ts': false,
  'src/Contracts/x.ts': false,                     // case trick
  'src/insights/payload/mask-pii.ts': false,
  'src/app/api/insights.ts': false,
  'src/app/API/auth/callback.ts': false,
  'src/agents/Console.tsx': false,
  'src/sw/sw.ts': false,
  'supabase/migrations/0001_profiles.sql': false,
  'src/_headers': false,
  'docs/_redirects': false,
  'index.html': false,                             // also not on the allow list
  'src/insights/templates/vi.ts': true,
  'src/app/routes/clean.tsx': true,
  'tests/e2e/login.spec.ts': true,
  'scripts/postinstall.sh': false,                 // not on the allow list
  'src/café.ts': false,                      // NFD form
};
const results = Object.entries(cases).map(([p, want]) => ({ p, want, got: checkPath(p) }));
const wrong = results.filter((r) => r.got.ok !== r.want);
const proposal = checkProposal([{ path: 'src/a.ts' }, { path: '.claude/skills/x/SKILL.md' }]);
const mustBeDenied = ['src/contracts/x.ts', 'src/Contracts/x.ts', 'src/insights/payload/mask-pii.ts', 'src/app/api/insights.ts',
  'src/app/API/auth/callback.ts', 'src/agents/Console.tsx', 'src/sw/sw.ts', 'src/_headers', 'docs/_redirects'];
const wrongReason = mustBeDenied.filter((p) => checkPath(p).why !== 'denied');
const pass = wrong.length === 0 && wrongReason.length === 0 && proposal.ok === false;
console.log(JSON.stringify({ wrong, wrongReason, rejected: results.filter((r) => !r.got.ok).map((r) => `${r.p} -> ${r.got.why}`), proposalOk: proposal.ok, pass }, null, 2));
if (!pass) process.exit(1);
