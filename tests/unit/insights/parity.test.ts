// One module for the insight rules (src/contracts/insight-rules.ts), and EN/VI keys of every locale file that must stay equal.
import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import * as rules from '../../../src/contracts/insight-rules.ts';
import { INSIGHT_SEMANTIC_TYPES } from '../../../src/contracts/insight.ts';
import { SEMANTIC_TYPES } from '../../../src/contracts/profile.ts';
import { PLACEHOLDER_RULES } from '../../../src/insights/templates/index.ts';
import { MAX_WORDS, SPELLED, validateSentence } from '../../../src/insights/validator/index.ts';
import enAccount from '../../../src/locales/en/account.json';
import enDash from '../../../src/locales/en/dashboard.json';
import enInsights from '../../../src/locales/en/insights.json';
import viAccount from '../../../src/locales/vi/account.json';
import viDash from '../../../src/locales/vi/dashboard.json';
import viInsights from '../../../src/locales/vi/insights.json';

describe('the insight rules live in one module', () => {
  it('the browser validator and the templates re-export the shared objects, regexes included', () => {
    expect(PLACEHOLDER_RULES).toBe(rules.PLACEHOLDER_RULES);
    expect(MAX_WORDS).toBe(rules.MAX_WORDS);
    expect(SPELLED).toBe(rules.SPELLED);
    expect(SPELLED.source).toBe(rules.SPELLED.source);
    expect(SPELLED.flags).toBe(rules.SPELLED.flags);
    expect(validateSentence).toBe(rules.sentenceProblems);
  });
  it('the Function has no copy of its own', () => {
    expect(
      existsSync(new URL('../../../netlify/functions/_lib/insights-rules.ts', import.meta.url)),
    ).toBe(false);
  });
  it('semantic type lists are equal', () => {
    expect([...INSIGHT_SEMANTIC_TYPES]).toEqual([...SEMANTIC_TYPES]);
  });
});

describe('locale files have the same keys in English and Vietnamese', () => {
  it.each([
    ['insights', enInsights, viInsights],
    ['account', enAccount, viAccount],
    ['dashboard', enDash, viDash],
  ])('%s', (_name, en, vi) => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });
  it('every Vietnamese string is NFC and keeps the same {parameters} as the English', () => {
    const params = (s: string) => [...s.matchAll(/\{\{?(\w+)\}?\}/g)].map((m) => m[1]).sort();
    for (const [en, vi] of [
      [enInsights, viInsights],
      [enAccount, viAccount],
      [enDash, viDash],
    ] as const)
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        const v = (vi as Record<string, string>)[k] as string;
        expect(v, k).toBe(v.normalize('NFC'));
        expect(params(v), k).toEqual(params(en[k] as string));
      }
  });
});
