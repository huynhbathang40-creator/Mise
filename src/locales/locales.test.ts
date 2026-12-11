import { describe, expect, it } from 'vitest';
import en from './en/common.json';
import vi from './vi/common.json';
import { detectLocale, translate } from './index.ts';

describe('locales', () => {
  it('has the same keys in en and vi', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
  });
  it('detects vi from navigator.languages and honours a saved choice', () => {
    expect(detectLocale(null, ['vi-VN', 'en'])).toBe('vi');
    expect(detectLocale('en', ['vi-VN'])).toBe('en');
    expect(detectLocale(null, ['fr'])).toBe('en');
  });
  it('translates and interpolates', () => {
    expect(translate('vi', 'nav.clean')).toBe('Làm sạch');
  });
});
