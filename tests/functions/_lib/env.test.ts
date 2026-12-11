import { afterEach, describe, expect, it } from 'vitest';
import { MissingEnvError, intEnv, readEnv, requireEnv } from '../../../netlify/functions/_lib/env.ts';

const touched: string[] = [];
function setEnv(name: string, value: string | undefined) {
  touched.push(name);
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
afterEach(() => {
  for (const n of touched.splice(0)) delete process.env[n];
});

describe('env helpers', () => {
  it('requireEnv returns the value, and throws a name-only error when unset or empty', () => {
    setEnv('MISE_TEST_SECRET', 'value-123');
    expect(requireEnv('MISE_TEST_SECRET')).toBe('value-123');
    setEnv('MISE_TEST_SECRET', '');
    expect(() => requireEnv('MISE_TEST_SECRET')).toThrow(MissingEnvError);
    setEnv('MISE_TEST_SECRET', undefined);
    try {
      requireEnv('MISE_TEST_SECRET');
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(MissingEnvError);
      expect((e as MissingEnvError).envName).toBe('MISE_TEST_SECRET');
    }
  });

  it('never puts a value in the error message', () => {
    setEnv('MISE_TEST_OTHER', 'super-secret-value');
    setEnv('MISE_TEST_MISSING', undefined);
    try {
      requireEnv('MISE_TEST_MISSING');
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('super-secret-value');
    }
  });

  it('readEnv treats an empty string as unset', () => {
    setEnv('MISE_TEST_EMPTY', '');
    expect(readEnv('MISE_TEST_EMPTY')).toBeUndefined();
  });

  it('intEnv accepts positive integers only, otherwise the default', () => {
    for (const [raw, want] of [['250', 250], [' 42 ', 42], ['0', 9], ['-5', 9], ['1.5', 9], ['abc', 9], ['', 9], ['1e3', 9]] as const) {
      setEnv('MISE_TEST_INT', raw);
      expect(intEnv('MISE_TEST_INT', 9)).toBe(want);
    }
    setEnv('MISE_TEST_INT', undefined);
    expect(intEnv('MISE_TEST_INT', 9)).toBe(9);
  });
});
