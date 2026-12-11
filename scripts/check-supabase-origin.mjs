#!/usr/bin/env node
// Path B keeps the Supabase origin in `connect-src` of the account and agents pages (ADR 0003, docs/07 "Fallback").
// netlify.toml cannot read environment variables, so the committed file holds the project origin (or the placeholder
// <PROJECT-REF> until the owner fills it in). Owner: netlify-engineer.
//
//   node scripts/check-supabase-origin.mjs [netlify.toml]            fail unless every origin equals VITE_SUPABASE_URL
//   node scripts/check-supabase-origin.mjs --write [netlify.toml]    replace the placeholder with VITE_SUPABASE_URL
//
// The project ref is public by design (it is also in dist/ and in the Supabase redirect list); this prints no key.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const PLACEHOLDER = '<PROJECT-REF>';
const ORIGIN = /https:\/\/(<PROJECT-REF>|[a-z0-9]{20})\.supabase\.co/g;

/** Returns problems (empty = ok) for a toml text and the expected `https://<ref>.supabase.co` (or undefined). */
export function checkOrigin(toml, expected) {
  const found = [...toml.matchAll(ORIGIN)].map((m) => m[0]);
  const problems = [];
  if (found.length === 0) problems.push('netlify.toml names no Supabase origin: the ACCOUNT CSP lost its connect-src entry');
  if (expected === undefined || expected === '') {
    problems.push('VITE_SUPABASE_URL is not set, so the toml origin cannot be checked');
    return problems;
  }
  for (const origin of new Set(found)) {
    if (origin.includes(PLACEHOLDER)) {
      problems.push(`netlify.toml still holds ${PLACEHOLDER}: run \`node scripts/check-supabase-origin.mjs --write\` once and commit`);
    } else if (origin !== expected) {
      problems.push(`netlify.toml names ${origin}, but VITE_SUPABASE_URL is ${expected}: they must be the same project`);
    }
  }
  return problems;
}

export function fillPlaceholder(toml, expected) {
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(expected ?? '')) throw new Error('VITE_SUPABASE_URL is not a Supabase project origin');
  return toml.replaceAll(`https://${PLACEHOLDER}.supabase.co`, expected);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const file = args.find((a) => !a.startsWith('--')) ?? 'netlify.toml';
  const expected = process.env.VITE_SUPABASE_URL;
  let text = readFileSync(file, 'utf8');
  if (write) {
    text = fillPlaceholder(text, expected);
    writeFileSync(file, text);
    console.log(`check-supabase-origin: wrote ${expected} into ${file}`);
  }
  const problems = checkOrigin(text, expected);
  if (problems.length > 0) {
    for (const p of problems) console.error(`check-supabase-origin: ${p}`);
    process.exit(1);
  }
  console.log('check-supabase-origin: ok');
}
