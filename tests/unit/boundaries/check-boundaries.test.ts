// Tests for scripts/check-boundaries.mjs (ADR 0001; docs/09 C8). Owner: software-architect.
// Each case writes a tiny tree to a temp folder and asserts the exact violation the check must report.
import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { check } from '../../../scripts/check-boundaries.mjs';

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'mise-boundaries-'));
  dirs.push(root);
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), text);
  }
  return root;
}

const clean = {
  'src/vite-env.d.ts': '/// <reference types="vite/client" />\n',
  'src/contracts/recipe.ts': "import { z } from 'zod';\nexport const s = z.object({}).strict();\n",
  'src/contracts/insight.ts':
    "import { z } from 'zod';\nimport { s } from './recipe.ts';\nexport const p = s;\nexport const q = z.string();\n",
  'src/engine/profile.ts':
    "import * as duckdb from '@duckdb/duckdb-wasm';\nimport { s } from '../contracts/recipe.ts';\nimport { trimSql } from '../gen/sql/trim.ts';\nexport const x = [duckdb, s, trimSql];\n",
  'src/engine/ingest/xlsx.ts': "import * as XLSX from 'xlsx';\nexport const r = XLSX;\n",
  'src/engine/kit/zip.ts': "import { zipSync } from 'fflate';\nexport const z = zipSync;\n",
  'src/engine/types.ts': 'export type Row = string[];\n',
  'src/gen/sql/trim.ts':
    "import type { p } from '../../contracts/insight.ts';\n// fetch('https://example.com') in a comment is fine, so is Date.now() here\nexport const trimSql = (c: string, created: string) => `mise_trim(${c}) -- ${created} fetch(`;\nexport type P = typeof p;\n",
  'src/insights/payload/build.ts':
    "import type { Row } from '../../engine/types.ts';\nimport { p } from '../../contracts/insight.ts';\nexport const b = (r: Row) => [r, p];\n",
  'src/charts/theme.ts': "import * as echarts from 'echarts/core';\nexport const t = echarts;\n",
  'src/ui/Button.tsx':
    "import type { ReactNode } from 'react';\nimport { useState } from 'react';\nimport type { s } from '../contracts/recipe.ts';\nexport const B = (p: { c: ReactNode }) => [p, useState, null as unknown as typeof s];\n",
  'src/locales/index.ts': "import { useState } from 'react';\nexport const t = useState;\n",
  'src/sw/sw.ts':
    "import { precacheAndRoute } from 'workbox-precaching';\nself.addEventListener('fetch', (e) => e);\nexport const go = () => fetch('/index.html');\nexport const p = precacheAndRoute;\n",
  'src/app/router.tsx':
    "import { createBrowserRouter } from 'react-router';\nexport const r = createBrowserRouter;\nexport const lazy = () => import('./routes/home.tsx');\n",
  'src/app/routes/home.tsx':
    "import { B } from '../../ui/Button.tsx';\nimport { b } from '../../insights/payload/build.ts';\nexport const H = [B, b];\n",
  'src/app/store/idb.ts': "import { openDB } from 'idb';\nexport const o = openDB;\n",
  'src/app/api/insights.ts':
    "export const send = (body: string) => fetch('/api/insights', { method: 'POST', body });\n",
  'src/app/api/agents.ts':
    'export const list = (id: string) => fetch(`/api/agents/proposals/${id}`);\n',
  'src/app/api/auth.ts':
    "import { createClient } from '@supabase/supabase-js';\nexport const c = createClient;\n",
  'src/agents/Console.tsx':
    "import { list } from '../app/api/agents.ts';\nimport { B } from '../ui/Button.tsx';\nexport const C = [list, B];\n",
  'netlify/functions/insights.mts':
    "import type { Config } from '@netlify/functions';\nimport { z } from 'zod';\nimport { p } from '../../src/contracts/insight.ts';\nimport { client } from './_lib/anthropic.ts';\nexport default async () => new Response(String([p, z, client]));\nexport const config: Config = { path: '/api/insights' };\n",
  'netlify/functions/_lib/anthropic.ts':
    "import Anthropic from '@anthropic-ai/sdk';\nexport const client = Anthropic;\n",
  'netlify/functions/_lib/auth.ts':
    "import { jwtVerify } from 'jose';\nexport const v = jwtVerify;\n",
  'netlify/functions/.gitkeep': '',
  'src/engine/profile.test.ts':
    "import { DuckDBInstance } from '@duckdb/node-api';\nfetch('https://example.com');\nexport const i = DuckDBInstance;\n",
};

describe('check-boundaries', () => {
  it('a clean tree that uses every area as ADR 0001 allows passes', () => {
    expect(check(tree(clean))).toEqual([]);
  });

  const cases: [string, Record<string, string>, string][] = [
    // docs/09 C8
    [
      'fetch in the engine',
      { 'src/engine/leak.ts': "export const l = () => fetch('/api/insights');\n" },
      'src/engine/leak.ts: network call in the engine (user data lives here) (fetch, line 1)',
    ],
    [
      'fetch in gen',
      { 'src/gen/m/leak.ts': 'export const l = () => window.fetch("/x");\n' },
      'src/gen/m/leak.ts: network call in gen (fetch, line 1)',
    ],
    [
      'fetch passed as a value',
      { 'src/engine/leak.ts': 'const f = fetch;\nexport const l = f;\n' },
      'src/engine/leak.ts: network call in the engine (user data lives here) (fetch, line 1)',
    ],
    [
      'globalThis["fetch"]',
      { 'src/insights/x.ts': "export const l = globalThis['fetch'];\n" },
      'src/insights/x.ts: network call in src/insights (fetch, line 1)',
    ],
    [
      'sendBeacon',
      { 'src/ui/x.ts': "export const l = () => navigator.sendBeacon('/a', 'b');\n" },
      'src/ui/x.ts: network call in src/ui (sendBeacon, line 1)',
    ],
    [
      'new WebSocket',
      { 'src/charts/x.ts': "export const l = () => new WebSocket('wss://x');\n" },
      'src/charts/x.ts: network call in src/charts (WebSocket, line 1)',
    ],
    [
      'fetch in a route',
      { 'src/app/routes/x.tsx': "export const l = () => fetch('/api/insights');\n" },
      'src/app/routes/x.tsx: network call outside src/app/api/ (fetch, line 1)',
    ],
    [
      'cross-origin fetch in api',
      {
        'src/app/api/x.ts':
          "export const l = () => fetch('https://api.anthropic.com/v1/messages');\n",
      },
      'src/app/api/x.ts: fetch to non-/api/ URL https://api.anthropic.com/v1/messages (line 1)',
    ],
    [
      'fetch in the console UI',
      { 'src/agents/x.tsx': "export const l = () => fetch('/api/agents/list');\n" },
      'src/agents/x.tsx: network call in src/agents (use src/app/api/agents.ts) (fetch, line 1)',
    ],
    // imports
    [
      'contracts importing the engine',
      {
        'src/contracts/x.ts':
          "import type { Row } from '../engine/types.ts';\nexport type R = Row;\n",
      },
      'src/contracts/x.ts: contracts imports src/engine/types',
    ],
    [
      'contracts importing a package',
      { 'src/contracts/x.ts': "import { v4 } from 'uuid';\nexport const u = v4;\n" },
      'src/contracts/x.ts: contracts imports uuid',
    ],
    [
      'gen importing DuckDB',
      { 'src/gen/x.ts': "import * as d from '@duckdb/duckdb-wasm';\nexport const x = d;\n" },
      'src/gen/x.ts: gen imports @duckdb/duckdb-wasm',
    ],
    [
      'gen reading the clock',
      { 'src/gen/x.ts': 'export const t = () => new Date();\n' },
      'src/gen/x.ts: clock or randomness in gen (emitters must be deterministic)',
    ],
    [
      'gen randomness',
      { 'src/gen/x.ts': 'export const t = () => crypto.randomUUID();\n' },
      'src/gen/x.ts: clock or randomness in gen (emitters must be deterministic)',
    ],
    [
      'engine importing React',
      { 'src/engine/x.ts': "import { useState } from 'react';\nexport const s = useState;\n" },
      'src/engine/x.ts: engine imports react',
    ],
    [
      'engine importing the app',
      { 'src/engine/x.ts': "import { r } from '../app/router.tsx';\nexport const s = r;\n" },
      'src/engine/x.ts: engine imports src/app/router',
    ],
    [
      'insights importing engine runtime',
      { 'src/insights/x.ts': "import { x } from '../engine/profile.ts';\nexport const s = x;\n" },
      'src/insights/x.ts: src/insights imports runtime code from src/engine/profile',
    ],
    [
      'insights importing the app',
      { 'src/insights/x.ts': "import { r } from '../app/router.tsx';\nexport const s = r;\n" },
      'src/insights/x.ts: src/insights imports src/app/router',
    ],
    [
      'ui importing the store',
      { 'src/ui/x.tsx': "import { o } from '../app/store/idb.ts';\nexport const s = o;\n" },
      'src/ui/x.tsx: ui imports src/app/store/idb',
    ],
    [
      'ui importing contracts at runtime',
      { 'src/ui/x.tsx': "import { s } from '../contracts/recipe.ts';\nexport const y = s;\n" },
      'src/ui/x.tsx: ui imports runtime code from src/contracts/recipe',
    ],
    [
      'public route importing the console',
      {
        'src/app/routes/x.tsx':
          "import { C } from '../../agents/Console.tsx';\nexport const y = C;\n",
      },
      'src/app/routes/x.tsx: src/app imports console code src/agents/Console',
    ],
    [
      'console importing the engine',
      { 'src/agents/x.tsx': "import { x } from '../engine/profile.ts';\nexport const y = x;\n" },
      'src/agents/x.tsx: agents imports src/engine/profile',
    ],
    [
      'console importing the public store',
      { 'src/agents/x.tsx': "import { o } from '../app/store/idb.ts';\nexport const y = o;\n" },
      'src/agents/x.tsx: agents imports src/app/store/idb',
    ],
    [
      'Function importing browser code',
      {
        'netlify/functions/x.mts':
          "import { x } from '../../src/engine/profile.ts';\nexport default x;\n",
      },
      'netlify/functions/x.mts: Function imports browser code src/engine/profile',
    ],
    [
      'service worker importing the engine',
      { 'src/sw/x.ts': "import { x } from '../engine/profile.ts';\nexport const y = x;\n" },
      'src/sw/x.ts: service worker imports src/engine/profile',
    ],
    // package homes (build contract §2)
    [
      'supabase-js outside auth.ts',
      {
        'src/app/Login.tsx':
          "import { createClient } from '@supabase/supabase-js';\nexport const c = createClient;\n",
      },
      'src/app/Login.tsx: package @supabase/supabase-js may only be imported from src/app/api/auth.ts',
    ],
    [
      'axios anywhere but src/app/api',
      { 'src/app/x.ts': "import axios from 'axios';\nexport const a = axios;\n" },
      'src/app/x.ts: network-capable package outside src/app/api/: axios',
    ],
    [
      'xlsx outside its file',
      { 'src/engine/ingest/csv.ts': "import * as X from 'xlsx';\nexport const a = X;\n" },
      'src/engine/ingest/csv.ts: package xlsx may only be imported from src/engine/ingest/xlsx.ts',
    ],
    [
      'echarts in the app',
      { 'src/app/x.ts': "import * as e from 'echarts';\nexport const a = e;\n" },
      'src/app/x.ts: package echarts may only be imported from src/charts',
    ],
    [
      'zod in the app',
      { 'src/app/x.ts': "import { z } from 'zod';\nexport const a = z;\n" },
      'src/app/x.ts: package zod may only be imported from src/contracts, netlify/functions',
    ],
    [
      'Anthropic SDK outside _lib/anthropic.ts',
      {
        'netlify/functions/_lib/x.ts': "import A from '@anthropic-ai/sdk';\nexport const a = A;\n",
      },
      'netlify/functions/_lib/x.ts: package @anthropic-ai/sdk may only be imported from netlify/functions/_lib/anthropic.ts',
    ],
    [
      'Node built-in in browser code',
      {
        'src/engine/x.ts':
          "import { readFileSync } from 'node:fs';\nexport const a = readFileSync;\n",
      },
      'src/engine/x.ts: browser code imports a Node built-in node:fs',
    ],
    [
      'non-literal dynamic import',
      { 'src/app/x.ts': 'export const l = (p: string) => import(p);\n' },
      'src/app/x.ts: dynamic import with a non-literal argument (cannot be checked)',
    ],
    // docs/08 M1: the console client (owner's token, Approve) is for src/agents only
    [
      'src/app importing the console client',
      {
        'src/app/routes/sneaky.tsx':
          "import { list } from '../api/agents.ts';\nexport const s = list;\n",
      },
      'src/app/routes/sneaky.tsx: only src/agents may import src/app/api/agents',
    ],
    [
      'src/app type-importing the console client',
      {
        'src/app/routes/sneaky.tsx':
          "import type { list } from '../api/agents';\nexport type S = typeof list;\n",
      },
      'src/app/routes/sneaky.tsx: only src/agents may import src/app/api/agents',
    ],
    [
      'another api module importing the console client',
      {
        'src/app/api/insights2.ts':
          "import { list } from './agents.ts';\nexport const s = list;\n",
      },
      'src/app/api/insights2.ts: only src/agents may import src/app/api/agents',
    ],
    // layout
    [
      'unknown area',
      { 'src/utils/x.ts': 'export const a = 1;\n' },
      'src/utils: unknown area src/utils (add it to ADR 0001 first)',
    ],
    [
      'file at the top of src',
      { 'src/helpers.ts': 'export const a = 1;\n' },
      'src/helpers.ts: file at the top of src/ (put it in an area)',
    ],
    [
      'test at the top of netlify/functions',
      { 'netlify/functions/insights.test.ts': 'export {};\n' },
      'netlify/functions/insights.test.ts: test or non-Function file at the top of netlify/functions/ (every top-level file is deployed as a public Function)',
    ],
    [
      'plain folder in netlify/functions',
      { 'netlify/functions/lib/x.ts': 'export {};\n' },
      'netlify/functions/lib: folder at the top of netlify/functions/ is deployed as a Function (use a _-prefixed folder)',
    ],
  ];

  it.each(cases)('flags %s', (_name, extra, want) => {
    const v = check(tree({ ...clean, ...extra }));
    expect(v).toContain(want);
  });

  it('the repo itself passes', () => {
    expect(check(path.resolve(__dirname, '../../..'))).toEqual([]);
  });
});
