import { describe, expect, it } from 'vitest';
import { analyse, isAmbiguous, readAs } from '../../../src/app/features/check/dateOrder.ts';

describe('date order helpers', () => {
  it('reads a value both ways and rejects impossible readings', () => {
    expect(readAs('05/11/2026', 'dmy')).toEqual({ y: 2026, m: 11, d: 5 });
    expect(readAs('05/11/2026', 'mdy')).toEqual({ y: 2026, m: 5, d: 11 });
    expect(readAs('25/11/2026', 'mdy')).toBeNull();
  });
  it('treats equal parts and parts above 12 as not ambiguous', () => {
    expect(isAmbiguous('05/11/2026')).toBe(true);
    expect(isAmbiguous('05/05/2026')).toBe(false);
    expect(isAmbiguous('25/11/2026')).toBe(false);
    expect(isAmbiguous('2026-11-05')).toBe(false);
  });
  it('suggests the reading that matches the neighbours (the demo file)', () => {
    const a = analyse(
      ['2026-11-01', '05/11/2026', '06/11/2026', '2026-11-03', 'Nov 4 2026', '10/11/2026', null],
      'en',
      'en-US',
    );
    expect(a.suggestion?.reason).toBe('neighbours');
    expect(a.suggestion?.order).toBe('dmy');
    expect(a.examples.length).toBeGreaterThan(0);
    expect(a.spans.dmy?.end).toEqual({ y: 2026, m: 11, d: 10 });
    expect(a.spans.mdy?.start.m).toBe(5);
    expect(a.neighbours).toContain('2026-11-01');
  });
  it('falls back to the language order, and flags mixed columns without a suggestion', () => {
    expect(analyse(['05/11/2026'], 'vi').suggestion).toEqual({ order: 'dmy', reason: 'locale' });
    expect(analyse(['05/11/2026'], 'en', 'en-US').suggestion).toEqual({
      order: 'mdy',
      reason: 'locale',
    });
    const mixed = analyse(['25/11/2026', '11/25/2026', '05/11/2026'], 'en');
    expect(mixed.mixed).toBe(true);
    expect(mixed.suggestion).toBeNull();
  });
});
