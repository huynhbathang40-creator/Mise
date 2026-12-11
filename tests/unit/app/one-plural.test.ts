import { describe, expect, it } from 'vitest';
import { fixOnePlural } from '../../../src/app/features/clean/CleanView.tsx';
describe('fixOnePlural', () => {
  it('uses the singular for exactly 1 in English', () => {
    expect(fixOnePlural('Trimmed spaces in 1 columns', 'en')).toBe('Trimmed spaces in 1 column');
    expect(fixOnePlural('1 cells changed, 14 rows left', 'en')).toBe('1 cell changed, 14 rows left');
    expect(fixOnePlural('3 cells changed, 1 rows left', 'en')).toBe('3 cells changed, 1 row left');
  });
  it('leaves other numbers and Vietnamese alone', () => {
    expect(fixOnePlural('11 columns, 21 rows', 'en')).toBe('11 columns, 21 rows');
    expect(fixOnePlural('1 cột', 'vi')).toBe('1 cột');
  });
});
