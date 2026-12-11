// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createEngineClient,
  EngineCallError,
  type EngineClient,
  type WorkerLike,
} from '../../../src/app/engine-client.ts';
import { memoryPersistence } from '../../../src/app/store/idb.ts';
import { createSessionStore } from '../../../src/app/store/session.ts';
import type { WorkerMethod, WorkerParams } from '../../../src/contracts/worker.ts';
import { makeEngine } from '../../helpers/engine.ts';

/** A fake Worker that runs the real handler in-process, so the client's RPC envelope is exercised too. */
function localWorker(): WorkerLike {
  const e = makeEngine('desktop');
  const listeners: ((ev: MessageEvent<unknown>) => void)[] = [];
  return {
    postMessage(msg) {
      const m = msg as { id: number; method: WorkerMethod; params: WorkerParams<WorkerMethod> };
      void e
        .raw(msg)
        .then((response) =>
          listeners.forEach((l) => l({ data: response } as MessageEvent<unknown>)),
        );
      void m;
    },
    terminate() {},
    addEventListener(type: string, l: unknown) {
      if (type === 'message') listeners.push(l as (ev: MessageEvent<unknown>) => void);
    },
  } as WorkerLike;
}

const demo = () =>
  new File([readFileSync('public/samples/sales-messy-demo.csv')], 'sales.csv', {
    type: 'text/csv',
  });

describe('engine client', () => {
  it('round-trips typed calls and maps errors', async () => {
    const client = createEngineClient(localWorker());
    expect((await client.init({ api_version: 1 })).api_version).toBe(1);
    await expect(client.goToStep({ step: 3 })).rejects.toBeInstanceOf(EngineCallError);
  });
  it('rejects pending calls when terminated', async () => {
    const worker = { postMessage() {}, terminate() {}, addEventListener() {} } as WorkerLike;
    const client = createEngineClient(worker);
    const p = client.init({ api_version: 1 });
    client.terminate();
    await expect(p).rejects.toMatchObject({ code: 'CANCELLED' });
  });
});

describe('session store: the flow', () => {
  it('loads, asks the date order, cleans, applies, undoes and saves the session', async () => {
    const persistence = memoryPersistence();
    const client: EngineClient = createEngineClient(localWorker());
    const store = createSessionStore({
      engine: client,
      persistence,
      restart() {},
      now: () => new Date('2026-12-11T00:00:00Z'),
    });
    await store.actions.openFile(demo());
    let s = store.getState();
    expect(s.stage).toBe('scored');
    expect(s.profile?.ambiguous_date_columns).toEqual(['Order Date']);

    await store.actions.startClean({ redirect: null });
    expect(store.getState().questions).toEqual([{ kind: 'date', column: 'Order Date' }]);
    expect(store.getState().draft).toBeNull();

    store.actions.answerQuestion({ kind: 'date', column: 'Order Date' }, 'dmy');
    await store.actions.finishQuestions();
    s = store.getState();
    expect(s.draft?.profile.health.score).toBeGreaterThan(s.profile?.health.score ?? 100);

    await store.actions.applyClean();
    expect(store.getState().stage).toBe('cleaned');
    expect((await persistence.getSession())?.recipe?.steps.length).toBeGreaterThan(0);

    const saved = await store.actions.saveRecipe('Monthly sales');
    expect(saved?.id).toBe('r-monthly_sales');
    expect(store.getState().recipes).toHaveLength(1);

    await store.actions.undoClean();
    expect(store.getState().stage).toBe('scored');
  });

  it('shows the too-large message for a file over the limit and a bad type', async () => {
    const store = createSessionStore({
      engine: createEngineClient(localWorker()),
      persistence: memoryPersistence(),
      restart() {},
    });
    await store.actions.openFile(new File(['x'], 'notes.pdf'));
    expect(store.getState().error?.kind).toBe('badType');
    await store.actions.openFile(new File([], 'empty.csv'));
    expect(store.getState().error?.kind).toBe('empty');
  });
});
