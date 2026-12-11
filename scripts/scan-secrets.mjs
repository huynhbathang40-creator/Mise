#!/usr/bin/env node
// Secret and prompt scan (D15, ADR 0004, docs/08 Phase B checklist item 10, docs/09 B4). Owner: netlify-engineer.
//
//   node scripts/scan-secrets.mjs [distDir] [--src-root <dir>]
//
// 1. Every file under distDir (default `dist`; .map files, workers, sw.js and .wasm included) is searched for secret
//    prefixes and for the Agent Console prompt markers. A file NAMED agents.json fails too.
// 2. Source rules over src/ and netlify/functions/ (not _generated/): no `new Anthropic(...)` without `apiKey`, none of the
//    never-set Supabase names, no CSP <meta> tag in an HTML entry.
// Matches print the file and the pattern name, never the surrounding text. Exit 1 on any hit.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Value-shaped where the bare word is also legitimate code: supabase-js and src/app/api/auth.ts REFUSE keys that start
// with `sb_secret_` or hold `service_role`, so those two words appear in a clean bundle. A real key is matched by its
// shape; a legacy service-role JWT is matched by decoding its payload (see `findServiceRoleJwt`).
export const DIST_PATTERNS = [
  [/sk-ant-/, 'Anthropic key prefix: sk-ant-'],
  [/github_pat_/, 'GitHub fine-grained token prefix: github_pat_'],
  [/ghp_[A-Za-z0-9]{20,}/, 'GitHub token: ghp_<token>'],
  [/sb_secret_[A-Za-z0-9_-]{16,}/, 'Supabase secret key: sb_secret_<key>'],
  [/GOCSPX-[A-Za-z0-9_-]{10,}/, 'Google OAuth client secret: GOCSPX-<secret>'],
  [/SUPABASE_SERVICE_ROLE_KEY|SUPABASE_JWT_SECRET/, 'never-set Supabase variable name'],
  [/prompt_sha/, 'agent prompt hash (ADR 0004): prompt_sha'],
  [/## Before you answer/, 'agent prompt sentinel (ADR 0004): ## Before you answer'],
  [/\.claude\/agents/, 'agent definition path text (ADR 0004): .claude/agents'],
  [/<knowledge_file path=/, 'agent knowledge marker (ADR 0004): <knowledge_file path='],
];
const FORBIDDEN_FILE_NAMES = new Set(['agents.json']);

// CN14 (docs/08): netlify/functions/** must not even mention these. (src/ is covered by the value-shaped DIST patterns.)
export const FUNCTION_SOURCE_WORDS = ['service_role', 'sb_secret_', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_JWT_SECRET'];

/** Legacy Supabase keys are JWTs: report one whose decoded payload says `service_role`. */
export function findServiceRoleJwt(buf) {
  const text = buf.toString('latin1');
  for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{8,}/g)) {
    try {
      const claims = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
      if (claims && claims.role === 'service_role') return true;
    } catch {
      /* not a JWT */
    }
  }
  return false;
}

function* walk(dir, skip = () => false) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (skip(full, entry)) continue;
    if (entry.isDirectory()) yield* walk(full, skip);
    else if (entry.isFile()) yield full;
  }
}

/** Scan a built site directory. Returns findings `{ file, rule }`. */
export function scanDist(distDir) {
  const findings = [];
  if (!existsSync(distDir)) return [{ file: distDir, rule: 'directory does not exist (build first)' }];
  for (const file of walk(distDir)) {
    const rel = path.relative(distDir, file).split(path.sep).join('/');
    if (FORBIDDEN_FILE_NAMES.has(path.basename(file))) findings.push({ file: rel, rule: 'file named agents.json (ADR 0004)' });
    const buf = readFileSync(file); // Buffer.includes works on text and binary alike
    const text = buf.toString('latin1'); // one char per byte: ASCII patterns match in text and binary files alike
    for (const [re, rule] of DIST_PATTERNS) if (re.test(text)) findings.push({ file: rel, rule });
    if (findServiceRoleJwt(buf)) findings.push({ file: rel, rule: 'Supabase service-role JWT' });
  }
  return findings;
}

/** `new Anthropic(` calls whose argument list has no `apiKey:`. */
export function anthropicWithoutKey(text) {
  const bad = [];
  const re = /new\s+Anthropic\s*\(/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    let depth = 1;
    let i = re.lastIndex;
    while (i < text.length && depth > 0) {
      if (text[i] === '(') depth++;
      else if (text[i] === ')') depth--;
      i++;
    }
    const args = text.slice(re.lastIndex, i - 1);
    if (!/\bapiKey\s*:/.test(args)) bad.push(m.index);
  }
  return bad;
}

/** Scan source folders under `root`. Returns findings `{ file, rule }`. */
export function scanSource(root) {
  const findings = [];
  const skip = (full, entry) => entry.isDirectory() && ['node_modules', '_generated', 'dist'].includes(entry.name);
  for (const area of ['src', 'netlify/functions']) {
    const dir = path.join(root, area);
    if (!existsSync(dir)) continue;
    for (const file of walk(dir, skip)) {
      if (!/\.(m?[jt]sx?|json|html)$/.test(file)) continue;
      // Test files plant these strings on purpose (the mutation checks); they live under tests/, not here, but skip *.test.* too.
      if (/\.(test|spec)\.[mc]?[jt]sx?$/.test(file)) continue;
      const rel = path.relative(root, file).split(path.sep).join('/');
      const text = readFileSync(file, 'utf8');
      if (rel.startsWith('netlify/functions/')) {
        for (const word of FUNCTION_SOURCE_WORDS) if (text.includes(word)) findings.push({ file: rel, rule: `never-set Supabase name in a Function: ${word}` });
      }
      for (const [re, rule] of DIST_PATTERNS.slice(0, 5)) if (re.test(text)) findings.push({ file: rel, rule });
      if (/\.[mc]?[jt]sx?$/.test(file) && anthropicWithoutKey(text).length > 0) {
        findings.push({ file: rel, rule: 'new Anthropic(...) without an explicit apiKey (docs/07)' });
      }
    }
  }
  for (const html of ['index.html', 'agents.html', 'account.html']) {
    const file = path.join(root, html);
    if (existsSync(file) && /http-equiv\s*=\s*["']?Content-Security-Policy/i.test(readFileSync(file, 'utf8'))) {
      findings.push({ file: html, rule: 'CSP <meta> tag: it would be a second policy (ADR 0003)' });
    }
  }
  return findings;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const rootIdx = args.indexOf('--src-root');
  const srcRoot = rootIdx >= 0 ? args[rootIdx + 1] : '.';
  const distDir = args.find((a, i) => !a.startsWith('--') && i !== rootIdx + 1) ?? 'dist';
  const findings = [...scanDist(distDir), ...scanSource(srcRoot)];
  if (findings.length > 0) {
    console.error('scan-secrets: FAILED (matched text is never printed)');
    for (const f of findings) console.error(`  ${f.file}: ${f.rule}`);
    process.exit(1);
  }
  const count = [...walk(distDir)].length;
  console.log(`scan-secrets: ok (${count} files in ${distDir}, source rules clean)`);
}
