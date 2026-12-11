// IndexedDB persistence (the only importer of `idb`): saved recipes and the last session. Everything stays on this device.
// `Persistence` is an interface so the store can run in tests with `memoryPersistence()`.
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { AutoCleanAnswers } from '../../engine/recipe/autoclean.ts';
import type { Recipe } from '../../contracts/recipe.ts';

export interface SavedRecipe {
  id: string;
  name: string;
  saved: string;
  recipe: Recipe;
}

/** What is needed to rebuild the engine state after a reload (SC-8). The file is kept as a Blob; it never leaves the device. */
export interface SessionRecord {
  file: Blob;
  info: { name: string; size: number; kind: 'csv' | 'xlsx'; origin: 'file' | 'demo' | 'sample' };
  load: {
    delimiter: string | null;
    encoding: string;
    sheet: string | null;
    header_row: number;
    sample_rows: number | null;
  };
  answers: AutoCleanAnswers;
  extras: { fill_median: string[]; cap_outliers: string[] };
  /** The cleaning recipe (effective steps and the dashboard spec) once the user pressed Apply. */
  recipe: Recipe | null;
}

export interface Persistence {
  listRecipes(): Promise<SavedRecipe[]>;
  putRecipe(r: SavedRecipe): Promise<void>;
  deleteRecipe(id: string): Promise<void>;
  getSession(): Promise<SessionRecord | null>;
  putSession(s: SessionRecord): Promise<void>;
  clearSession(): Promise<void>;
  clearAll(): Promise<void>;
}

interface MiseDb extends DBSchema {
  recipes: { key: string; value: SavedRecipe };
  session: { key: string; value: SessionRecord };
}

const SESSION_KEY = 'last';

export function idbPersistence(name = 'mise'): Persistence {
  let db: Promise<IDBPDatabase<MiseDb>> | null = null;
  const open = () =>
    (db ??= openDB<MiseDb>(name, 1, {
      upgrade(d) {
        d.createObjectStore('recipes', { keyPath: 'id' });
        d.createObjectStore('session');
      },
    }));
  return {
    async listRecipes() {
      const all = await (await open()).getAll('recipes');
      return all.sort((a, b) => b.saved.localeCompare(a.saved));
    },
    async putRecipe(r) {
      await (await open()).put('recipes', r);
    },
    async deleteRecipe(id) {
      await (await open()).delete('recipes', id);
    },
    async getSession() {
      return (await (await open()).get('session', SESSION_KEY)) ?? null;
    },
    async putSession(s) {
      await (await open()).put('session', s, SESSION_KEY);
    },
    async clearSession() {
      await (await open()).delete('session', SESSION_KEY);
    },
    async clearAll() {
      const d = await open();
      await Promise.all([d.clear('recipes'), d.clear('session')]);
    },
  };
}

export function memoryPersistence(): Persistence {
  const recipes = new Map<string, SavedRecipe>();
  let session: SessionRecord | null = null;
  return {
    listRecipes: async () => [...recipes.values()].sort((a, b) => b.saved.localeCompare(a.saved)),
    putRecipe: async (r) => void recipes.set(r.id, r),
    deleteRecipe: async (id) => void recipes.delete(id),
    getSession: async () => session,
    putSession: async (s) => void (session = s),
    clearSession: async () => void (session = null),
    clearAll: async () => {
      recipes.clear();
      session = null;
    },
  };
}
