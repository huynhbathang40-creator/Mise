#!/usr/bin/env node
// Empty-environment build check (interview 04 R1, docs/07 "Build: the empty environment"). Owner: netlify-engineer.
//
//   node scripts/assert-clean-env.mjs [--require-supabase]
//
// The Free plan has no env scopes, so every Netlify variable is visible to the build. The build command therefore runs
// under `env -i` and passes only PATH, HOME, CI, NODE_ENV and the two public Supabase values. This script fails the
// build when anything else is present, or when a name looks like a secret. It never prints a value.
import { fileURLToPath } from 'node:url';

export const ALLOWED = new Set(['PATH', 'HOME', 'CI', 'NODE_ENV', 'VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY']);
// Added by the shell, npm, Node or the locale; they carry no Netlify variable.
const SHELL_ADDED = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'INIT_CWD', 'NODE', 'LANG', 'TERM', 'TMPDIR', 'EXEPATH', 'COLORTERM']);
const SHELL_PREFIXES = ['npm_', 'LC_', 'NODE_', 'BASH_FUNC_'];
export const SECRET_NAME = /ANTHROPIC|GITHUB|SECRET|TOKEN|KEY|GOCSPX|SUPABASE_(SERVICE|JWT)|PASSWORD/i;
const PUBLIC_OK = new Set(['VITE_SUPABASE_PUBLISHABLE_KEY']);

/** Returns a list of problems (empty = clean). `env` is injected so tests do not touch the real environment. */
export function checkEnv(env, { requireSupabase = false } = {}) {
  const problems = [];
  for (const name of Object.keys(env)) {
    if (PUBLIC_OK.has(name)) continue;
    if (SECRET_NAME.test(name) && !name.startsWith('npm_')) {
      problems.push(`${name}: a secret-looking variable is present in the build environment`);
    } else if (!ALLOWED.has(name) && !SHELL_ADDED.has(name) && !SHELL_PREFIXES.some((p) => name.startsWith(p))) {
      problems.push(`${name}: not on the allowed list (PATH, HOME, CI, NODE_ENV, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLISHABLE_KEY)`);
    }
  }
  const url = env.VITE_SUPABASE_URL;
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (requireSupabase) {
    if (!url) problems.push('VITE_SUPABASE_URL is not set (set it in Netlify, Production context)');
    if (!key) problems.push('VITE_SUPABASE_PUBLISHABLE_KEY is not set (set it in Netlify, Production context)');
  }
  if (url && !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(url)) {
    problems.push('VITE_SUPABASE_URL must look like https://<20-character ref>.supabase.co (no path, no trailing slash)');
  }
  if (key) {
    if (/^sb_secret_/.test(key)) problems.push('VITE_SUPABASE_PUBLISHABLE_KEY holds a secret key (sb_secret_...)');
    const claims = jwtClaims(key);
    if (claims && claims.role === 'service_role') problems.push('VITE_SUPABASE_PUBLISHABLE_KEY holds a service_role key');
  }
  return problems;
}

function jwtClaims(token) {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const problems = checkEnv(process.env, { requireSupabase: process.argv.includes('--require-supabase') });
  if (problems.length > 0) {
    console.error('assert-clean-env: the build environment is not clean (values are never printed):');
    for (const p of problems) console.error(`  - ${p}`);
    console.error('The build command must run under `env -i` (docs/07). A failed build never publishes.');
    process.exit(1);
  }
  console.log('assert-clean-env: ok');
}
