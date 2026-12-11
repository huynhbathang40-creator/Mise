// Copies that must stay equal: the Function's validator rules vs src/insights, and EN/VI keys of every locale file.
import { describe, expect, it } from 'vitest';
import * as fnRules from '../../../netlify/functions/_lib/insights-rules.ts';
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

describe('Function rules equal the browser validator', () => {
  it('same placeholder rules, word cap and number-word pattern', () => {
    expect(fnRules.PLACEHOLDER_RULES).toEqual(PLACEHOLDER_RULES);
    expect(fnRules.MAX_WORDS).toBe(MAX_WORDS);
    expect(fnRules.SPELLED.source).toBe(SPELLED.source);
    expect(fnRules.SPELLED.flags).toBe(SPELLED.flags);
  });
  it('agree on a spread of sentences', () => {
    const fact = {
      id: 'i1',
      kind: 'period_change' as const,
      columns: [0],
      grain: 'month' as const,
      values: {
        change: { t: 'number' as const, value: 1, fmt: 'percent' as const },
        period: { t: 'period' as const, value: '2026-11' },
      },
    };
    const sentences = [
      '{{change}} in {{period}}.',
      '{{change}} {{period}} 5',
      '{{change}} in {{period}} and half',
      '{{period}}',
      '{{change}} {{period}} {{x}}',
      '{{change}} {{period}} <b>',
      '{{change}} {{period}} gấp đôi',
      'Quarter {{change}} {{period}}',
    ];
    for (const s of sentences)
      expect(fnRules.sentenceProblems(s, fact, ['Quarter']).sort(), s).toEqual(
        validateSentence(s, fact, ['Quarter']).sort(),
      );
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
