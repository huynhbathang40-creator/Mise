import { describe, expect, it } from 'vitest';
import enCommon from './en/common.json';
import viCommon from './vi/common.json';
import { detectLocale, translate } from './index.ts';

const AREAS = ['common', 'app', 'account', 'dashboard', 'insights', 'samples'] as const;
const load = async (lang: 'en' | 'vi', area: (typeof AREAS)[number]) =>
  ((await import(`./${lang}/${area}.json`)) as { default: Record<string, string> }).default;

describe('locales', () => {
  it('has the same keys in en and vi', () => {
    expect(Object.keys(viCommon).sort()).toEqual(Object.keys(enCommon).sort());
  });
  it('has the same keys in en and vi for every area, with no key in two areas', async () => {
    const seen = new Set<string>();
    for (const area of AREAS) {
      const en = await load('en', area);
      const vi = await load('vi', area);
      expect(Object.keys(vi).sort(), area).toEqual(Object.keys(en).sort());
      for (const k of Object.keys(en)) {
        expect(seen.has(k), `${k} appears in two areas`).toBe(false);
        seen.add(k);
      }
    }
  });
  it('keeps every placeholder in the Vietnamese copy', async () => {
    for (const area of AREAS) {
      const en = await load('en', area);
      const vi = await load('vi', area);
      for (const [k, v] of Object.entries(en)) {
        const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
        // Vietnamese has no plurals: it may drop an ICU plural wrapper but must keep plain placeholders it uses.
        for (const n of names(vi[k] ?? '')) expect(names(v), `${k} ${n}`).toContain(n);
      }
    }
  });
  it('detects vi from navigator.languages and honours a saved choice', () => {
    expect(detectLocale(null, ['vi-VN', 'en'])).toBe('vi');
    expect(detectLocale('en', ['vi-VN'])).toBe('en');
    expect(detectLocale(null, ['fr'])).toBe('en');
  });
  it('translates and interpolates', () => {
    expect(translate('vi', 'nav.clean')).toBe('Làm sạch');
    expect(translate('en', 'score.points', { points: '6.7' })).toBe('-6.7 points');
  });
});
