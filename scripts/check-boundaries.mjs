#!/usr/bin/env node
// Module boundary check (ADR 0001, build contract §1.5, §1.6 and §2; docs/09 C8). Owner: software-architect.
// Grown from knowledge/software-architect/examples/01-check-boundaries.mjs.
//
//   node scripts/check-boundaries.mjs [root]     exit 0 = clean, 1 = violations (printed one per line)
//
// What it checks, for every .ts/.tsx/.mts file under src/ and netlify/functions/ (test files excluded):
//  1. Import rules per area (ADR 0001 table), read with the TypeScript compiler API (`preProcessFile`).
//  2. Package homes (build contract §2): e.g. DuckDB only in src/engine, supabase-js only in src/app/api/auth.ts.
//  3. Network calls, found in the AST (not by regex, so comments and strings do not count): `fetch`,
//     `XMLHttpRequest`, `WebSocket`, `EventSource`, `sendBeacon`, `importScripts`, `WebTransport`,
//     `RTCPeerConnection`, as calls, `new`, references or `globalThis['fetch']`. Allowed only in src/app/api/
//     and src/sw/ (the service worker). In src/app/api/ a literal fetch URL must be same-origin `/api/...`.
//  4. Layout: no unknown src/ area (a new area needs an ADR 0001 change), no stray file at the top of src/,
//     and nothing but Function entry files and `_`-folders at the top of netlify/functions/ (every top-level
//     file there is deployed as a public Function).
// The static check cannot see a library that calls fetch internally; that is why network-capable packages
// have fixed homes, and why the CSP (ADR 0003) stays the runtime backstop.
//
// TypeScript's JS compiler API is installed as the alias `typescript-api` (build contract §2).
import ts from 'typescript-api';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AREAS = [
  'contracts',
  'engine',
  'gen',
  'insights',
  'charts',
  'ui',
  'app',
  'agents',
  'locales',
  'sw',
];
const SOURCE = /\.(m?ts|tsx)$/;
const TEST = /\.(test|spec)\.[mc]?[jt]sx?$/;

const NET_GLOBALS = new Set([
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'importScripts',
  'WebTransport',
  'RTCPeerConnection',
]);
const NET_ANY_MEMBER = new Set(['sendBeacon', 'importScripts']);
const GLOBAL_OBJECTS = new Set([
  'window',
  'self',
  'globalThis',
  'navigator',
  'top',
  'parent',
  'frames',
]);

// Packages that do network I/O: only src/app/api/ may import them in the browser (ADR 0001).
const NET_PACKAGES =
  /^(@supabase\/|@anthropic-ai\/|axios$|ky$|got$|node-fetch$|undici$|cross-fetch$|isomorphic-fetch$|superagent$|socket\.io-client$|graphql-request$|ws$)/;

// Package homes (build contract §2). Runtime imports only; `import type` is free.
const PACKAGE_HOMES = [
  [/^react(-dom)?(\/|$)/, ['src/app', 'src/ui', 'src/agents', 'src/locales']],
  [/^react-router(\/|$)/, ['src/app', 'src/agents']],
  [/^zod(\/|$)/, ['src/contracts', 'netlify/functions']],
  [/^@duckdb\/duckdb-wasm(\/|$)/, ['src/engine']],
  [/^xlsx(\/|$)/, ['src/engine/ingest/xlsx.ts']],
  [/^echarts(\/|$)/, ['src/charts']],
  [/^fflate(\/|$)/, ['src/engine/kit/zip.ts']],
  [/^idb(\/|$)/, ['src/app/store/idb.ts']],
  [/^@supabase\//, ['src/app/api/auth.ts']],
  [/^@netlify\//, ['netlify/functions']],
  [/^jose(\/|$)/, ['netlify/functions/_lib/auth.ts']],
  [/^@anthropic-ai\/sdk(\/|$)/, ['netlify/functions/_lib/anthropic.ts']],
  [/^workbox-/, ['src/sw']],
];

// ADR 0001 "May import", for src/ areas (packages are handled by PACKAGE_HOMES and the area rules below).
// `typeOnly`: allowed with `import type` only. src/app may import every area except src/agents.
const SRC_ALLOW = {
  'src/contracts': { any: [], typeOnly: [] },
  'src/engine': { any: ['src/contracts', 'src/gen'], typeOnly: [] },
  'src/gen': { any: ['src/contracts'], typeOnly: [] },
  'src/insights': { any: ['src/contracts', 'src/locales', 'src/engine'], typeOnly: ['src/engine'] },
  'src/charts': { any: ['src/contracts'], typeOnly: [] },
  'src/ui': { any: ['src/locales', 'src/contracts'], typeOnly: ['src/contracts'] },
  'src/locales': { any: [], typeOnly: [] },
  'src/sw': { any: [], typeOnly: [] },
  'src/app': {
    any: [
      'src/contracts',
      'src/engine',
      'src/gen',
      'src/insights',
      'src/charts',
      'src/ui',
      'src/locales',
      'src/sw',
    ],
    typeOnly: [],
  },
  'src/agents': {
    any: ['src/ui', 'src/contracts', 'src/locales', 'src/app/api/agents', 'src/app/api/auth'],
    typeOnly: [],
  },
};
const AREA_LABEL = {
  'src/contracts': 'contracts',
  'src/engine': 'engine',
  'src/gen': 'gen',
  'src/ui': 'ui',
  'src/agents': 'agents',
  'src/sw': 'service worker',
  'src/locales': 'locales',
};

const toPosix = (p) => p.split(path.sep).join('/');
const under = (d, ...areas) => areas.some((a) => d === a || d.startsWith(a + '/'));
const noExt = (d) => d.replace(/\.(m?[jt]sx?)$/, '');
const isPkg = (d) =>
  !d.startsWith('src/') && !d.startsWith('netlify/') && !d.startsWith('.') && !d.startsWith('/');
const isNodeBuiltin = (d) =>
  d.startsWith('node:') ||
  /^(fs|path|os|child_process|http|https|net|tls|dgram|worker_threads)(\/|$)/.test(d);

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((f) => {
    if (f === 'node_modules' || f === '_generated' || f.startsWith('.')) return [];
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : SOURCE.test(f) && !TEST.test(f) ? [p] : [];
  });
}

/** Network uses found in the AST. Returns [{line, what, url?}] where url is the literal first fetch argument. */
function networkUses(file, text) {
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out = [];
  const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const literal = (n) =>
    n && (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n))
      ? n.text
      : n && ts.isTemplateExpression(n)
        ? n.head.text
        : null;
  const visit = (n) => {
    if (ts.isIdentifier(n) && NET_GLOBALS.has(n.text)) {
      const p = n.parent;
      const isName =
        (ts.isPropertyAccessExpression(p) && p.name === n) ||
        (ts.isPropertyAssignment(p) && p.name === n) ||
        ((ts.isMethodDeclaration(p) ||
          ts.isPropertyDeclaration(p) ||
          ts.isPropertySignature(p) ||
          ts.isMethodSignature(p)) &&
          p.name === n) ||
        ts.isImportSpecifier(p) ||
        ts.isExportSpecifier(p) ||
        ts.isTypeReferenceNode(p) ||
        ts.isQualifiedName(p) ||
        ((ts.isVariableDeclaration(p) ||
          ts.isParameter(p) ||
          ts.isFunctionDeclaration(p) ||
          ts.isBindingElement(p)) &&
          p.name === n);
      if (!isName)
        out.push({
          line: line(n),
          what: n.text,
          url: ts.isCallExpression(p) && p.expression === n ? literal(p.arguments[0]) : undefined,
        });
    }
    if (ts.isPropertyAccessExpression(n)) {
      const name = n.name.text;
      const obj = ts.isIdentifier(n.expression) ? n.expression.text : null;
      if (NET_ANY_MEMBER.has(name) || (NET_GLOBALS.has(name) && obj && GLOBAL_OBJECTS.has(obj))) {
        const p = n.parent;
        out.push({
          line: line(n),
          what: name,
          url: ts.isCallExpression(p) && p.expression === n ? literal(p.arguments[0]) : undefined,
        });
      }
    }
    if (ts.isElementAccessExpression(n)) {
      const key = literal(n.argumentExpression);
      if (key && (NET_GLOBALS.has(key) || NET_ANY_MEMBER.has(key)))
        out.push({ line: line(n), what: key });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

export function check(root) {
  const v = [];
  const bad = (rel, why) => v.push(`${rel}: ${why}`);

  // Layout: top of src/ and of netlify/functions/
  const src = path.join(root, 'src');
  if (existsSync(src))
    for (const f of readdirSync(src)) {
      if (f.startsWith('.')) continue;
      const isDir = statSync(path.join(src, f)).isDirectory();
      if (isDir && !AREAS.includes(f))
        bad(`src/${f}`, `unknown area src/${f} (add it to ADR 0001 first)`);
      if (!isDir && !f.endsWith('.d.ts'))
        bad(`src/${f}`, 'file at the top of src/ (put it in an area)');
    }
  const fnDir = path.join(root, 'netlify', 'functions');
  if (existsSync(fnDir))
    for (const f of readdirSync(fnDir)) {
      if (f.startsWith('.')) continue;
      const isDir = statSync(path.join(fnDir, f)).isDirectory();
      if (isDir && !f.startsWith('_'))
        bad(
          `netlify/functions/${f}`,
          'folder at the top of netlify/functions/ is deployed as a Function (use a _-prefixed folder)',
        );
      if (!isDir && (TEST.test(f) || !/\.m?ts$/.test(f)))
        bad(
          `netlify/functions/${f}`,
          'test or non-Function file at the top of netlify/functions/ (every top-level file is deployed as a public Function)',
        );
    }

  const files = [...walk(src), ...walk(fnDir)];
  for (const file of files) {
    const rel = toPosix(path.relative(root, file));
    const text = readFileSync(file, 'utf8');
    const pre = ts.preProcessFile(text, true, true);
    const target = (spec) =>
      spec.startsWith('.')
        ? noExt(toPosix(path.relative(root, path.resolve(path.dirname(file), spec))))
        : spec;
    const typeOnly = new Set(
      [...text.matchAll(/(?:import|export)\s+type\s[^;]*?from\s*['"]([^'"]+)['"]/g)].map((m) =>
        target(m[1]),
      ),
    );
    const deps = pre.importedFiles.map((i) => target(i.fileName));
    const runtime = deps.filter((d) => !typeOnly.has(d));
    const area = rel.split('/').slice(0, 2).join('/');
    const me = noExt(rel);
    const net = networkUses(file, text);
    const forbid = (list, why) => list.forEach((d) => bad(rel, `${why} ${d}`));
    const isSrc = rel.startsWith('src/');

    // Dynamic imports must be string literals, or the check cannot follow them.
    if (
      isSrc &&
      /\bimport\s*\(\s*(?!['"`])/.test(
        text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, ''),
      )
    )
      bad(rel, 'dynamic import with a non-literal argument (cannot be checked)');

    // Cross-cutting rules
    if (area !== 'src/agents')
      forbid(
        deps.filter((d) => under(d, 'src/agents')),
        `${area} imports console code`,
      );
    // The console client carries the owner's token to Approve: only src/agents/** may import it (docs/08 M1).
    if (area !== 'src/agents' && me !== 'src/app/api/agents')
      forbid(
        deps.filter((d) => d === 'src/app/api/agents'),
        'only src/agents may import',
      );
    if (isSrc)
      forbid(
        deps.filter((d) => isNodeBuiltin(d)),
        'browser code imports a Node built-in',
      );
    if (isSrc && !rel.startsWith('src/app/api/'))
      forbid(
        runtime.filter((d) => isPkg(d) && NET_PACKAGES.test(d)),
        'network-capable package outside src/app/api/:',
      );
    for (const d of runtime.filter(isPkg))
      for (const [re, homes] of PACKAGE_HOMES)
        if (re.test(d) && !homes.some((h) => me === noExt(h) || under(rel, h)))
          bad(rel, `package ${d} may only be imported from ${homes.join(', ')}`);

    // Imports between src/ areas: the "May import" column of ADR 0001, as allow lists.
    const allow = SRC_ALLOW[area];
    if (allow) {
      const label = AREA_LABEL[area] ?? area;
      forbid(
        deps.filter(
          (d) => d.startsWith('src/') && !under(d, 'src/agents') && !under(d, area, ...allow.any),
        ),
        `${label} imports`,
      );
      forbid(
        runtime.filter((d) => allow.typeOnly.some((t) => under(d, t))),
        `${label} imports runtime code from`,
      );
    }
    if (area === 'src/contracts')
      forbid(
        deps.filter((d) => isPkg(d) && d !== 'zod'),
        'contracts imports',
      );
    if (area === 'src/gen')
      forbid(
        deps.filter((d) => isPkg(d)),
        'gen imports',
      );
    if (area === 'src/engine')
      forbid(
        deps.filter((d) => d === 'react' || d.startsWith('react-')),
        'engine imports',
      );

    // Network: only src/app/api/ (and the service worker, which must fetch to serve the app).
    const NO_NET = {
      'src/contracts': 'network call in contracts',
      'src/engine': 'network call in the engine (user data lives here)',
      'src/gen': 'network call in gen',
      'src/insights': 'network call in src/insights',
      'src/charts': 'network call in src/charts',
      'src/ui': 'network call in src/ui',
      'src/locales': 'network call in src/locales',
      'src/agents': 'network call in src/agents (use src/app/api/agents.ts)',
    };
    if (NO_NET[area]) net.forEach((n) => bad(rel, `${NO_NET[area]} (${n.what}, line ${n.line})`));
    if (area === 'src/gen') {
      const code = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      if (
        /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bMath\.random\s*\(|\brandomUUID\s*\(|\bperformance\.now\s*\(/.test(
          code,
        )
      )
        bad(rel, 'clock or randomness in gen (emitters must be deterministic)');
    }
    if (area === 'src/app') {
      const inApi = rel.startsWith('src/app/api/');
      if (!inApi)
        net.forEach((n) =>
          bad(rel, `network call outside src/app/api/ (${n.what}, line ${n.line})`),
        );
      if (inApi)
        for (const n of net) {
          if (n.what !== 'fetch' || n.url === undefined) continue;
          if (n.url === null) continue; // non-literal URL: reviewed by hand (privacy review of src/app/api/)
          if (!n.url.startsWith('/api/'))
            bad(rel, `fetch to non-/api/ URL ${n.url} (line ${n.line})`);
        }
      if (inApi && /['"`]https?:\/\//.test(text))
        bad(rel, 'absolute http(s) URL literal in src/app/api/ (same-origin paths only, ADR 0003)');
    }
    if (rel.startsWith('netlify/functions/'))
      forbid(
        deps.filter((d) => d.startsWith('src/') && !under(d, 'src/contracts')),
        'Function imports browser code',
      );
  }
  return v;
}

const invoked =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invoked) {
  const root = path.resolve(
    process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
  );
  const v = check(root);
  console.log(v.join('\n') || 'check-boundaries: OK');
  process.exit(v.length ? 1 : 0);
}
