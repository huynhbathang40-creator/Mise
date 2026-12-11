import { describe, expect, it, vi } from 'vitest';
import { pickBundle } from '../../../src/engine/duckdb.ts';

const eh = { mainModule: '/eh.wasm', mainWorker: '/eh.js' };
const mvp = { mainModule: '/mvp.wasm', mainWorker: '/mvp.js' };

describe('pickBundle', () => {
  it('uses eh when selectBundle picks it, and never loads mvp', async () => {
    const loadMvp = vi.fn(async () => mvp);
    const r = await pickBundle(async (b) => b.eh, async () => eh, loadMvp);
    expect(r.kind).toBe('eh');
    expect(r.mainModule).toBe('/eh.wasm');
    expect(loadMvp).not.toHaveBeenCalled();
  });
  it('lazy-loads mvp only when selectBundle falls back to the placeholder', async () => {
    const loadMvp = vi.fn(async () => mvp);
    const r = await pickBundle(async (b) => b.mvp, async () => eh, loadMvp);
    expect(r).toMatchObject({ kind: 'mvp', mainModule: '/mvp.wasm' });
    expect(loadMvp).toHaveBeenCalledOnce();
  });
});
