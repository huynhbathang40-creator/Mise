// The session store: what the screens share. A small observable (React context + useSyncExternalStore in store.tsx), with
// the engine client and the persistence injected so it runs under Vitest with fakes. The engine is the source of truth for
// data; this holds profiles, answers, the recipe and the screen state. Nothing here is sent anywhere.
import type { DashboardSpec } from '../../contracts/dashboard.ts';
import type { Profile } from '../../contracts/profile.ts';
import type { Recipe } from '../../contracts/recipe.ts';
import { recipeSchema } from '../../contracts/recipe.ts';
import type { WorkerResult } from '../../contracts/worker.ts';
import { healthConfig } from '../../engine/config/index.ts';
import { SIZE_LIMITS, MB, detectDevice } from '../../engine/ingest/limits.ts';
import { buildAutoCleanRecipe, type AutoCleanAnswers } from '../../engine/recipe/autoclean.ts';
import { withEffectiveSteps } from '../../engine/recipe/run.ts';
import { fetchDemoFile } from '../api/demo.ts';
import { loadSample } from '../api/worldbank.ts';
import { EngineCallError, type EngineClient } from '../engine-client.ts';
import type { Persistence, SavedRecipe, SessionRecord } from './idb.ts';

type ApplyResult = WorkerResult<'applyRecipe'>;
export type FileKind = 'csv' | 'xlsx';
export type FileOrigin = SessionRecord['info']['origin'];
export type BusyKind = 'load' | 'clean' | 'kit';

export interface Busy {
  kind: BusyKind;
  /** 'reading' | 'checking' | 'scoring' | 'cleaning' | 'building': the named step shown in the progress line. */
  step: 'reading' | 'checking' | 'scoring' | 'cleaning' | 'building';
  done: number;
  total: number | null;
}

export interface AppError {
  kind: 'tooLarge' | 'badType' | 'unreadable' | 'empty' | 'memory' | 'engine';
  size?: string;
  limit?: string;
  /** A CSV over the limit can be profiled on its first rows (D8). */
  canSample?: boolean;
}

export type Question =
  | { kind: 'date'; column: string }
  | { kind: 'number'; column: string; candidates: readonly string[] };

export interface Draft {
  recipe: Recipe;
  applied: ApplyResult;
  profile: Profile;
}

export interface Mismatch {
  name: string;
  missing: string[];
  extra: string[];
  renames: { expected: string; actual: string }[];
}

export interface SessionState {
  stage: 'empty' | 'scored' | 'cleaned';
  busy: Busy | null;
  file: SessionRecord['info'] | null;
  load: SessionRecord['load'] | null;
  headerRow: number;
  error: AppError | null;
  /** An Excel file with several sheets waits for the user's pick. */
  sheetChoice: { sheets: string[] } | null;
  profile: Profile | null;
  answers: AutoCleanAnswers;
  extras: { fill_median: string[]; cap_outliers: string[] };
  /** Open while Auto-Clean needs an answer before it can run. */
  questions: Question[] | null;
  /** Auto-Clean run but not yet applied by the user (the Before/After preview). */
  draft: Draft | null;
  cleanError: boolean;
  /** The applied recipe (effective steps, dashboard spec). */
  recipe: Recipe | null;
  cleanProfile: Profile | null;
  /** Changes whenever the data in the engine changes: charts and insights re-query on it. */
  dataKey: string;
  notice: { kind: 'cleaned'; score: number } | { kind: 'undone' } | { kind: 'deleted' } | null;
  /** A saved recipe chosen on Home to replay on the next file. */
  replay: SavedRecipe | null;
  replayNote: { kind: 'applied'; name: string } | { kind: 'dates'; columns: string[] } | null;
  mismatch: Mismatch | null;
  /** Ask the shell to move to this path once (replay goes straight to the preview). */
  redirect: string | null;
  recipes: SavedRecipe[];
  restoring: boolean;
}

export const EMPTY: SessionState = {
  stage: 'empty',
  busy: null,
  file: null,
  load: null,
  headerRow: 1,
  error: null,
  sheetChoice: null,
  profile: null,
  answers: {},
  extras: { fill_median: [], cap_outliers: [] },
  questions: null,
  draft: null,
  cleanError: false,
  recipe: null,
  cleanProfile: null,
  dataKey: '0',
  notice: null,
  replay: null,
  replayNote: null,
  mismatch: null,
  redirect: null,
  recipes: [],
  restoring: false,
};

export const SAMPLE_ROWS = 100_000;

const kindOf = (name: string): FileKind | null => {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') return 'csv';
  if (ext === 'xlsx' || ext === 'xls') return 'xlsx';
  return null;
};

export const formatMb = (bytes: number): string =>
  `${new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(bytes / MB)} MB`;

function mapError(e: unknown): AppError {
  if (e instanceof EngineCallError) {
    if (e.code === 'FILE_TOO_LARGE') {
      const d = e.details ?? {};
      return {
        kind: 'tooLarge',
        size: typeof d.size === 'number' ? formatMb(d.size) : '',
        limit: typeof d.limit === 'number' ? formatMb(d.limit) : '',
        canSample: d.can_sample === true,
      };
    }
    if (e.code === 'UNSUPPORTED_FILE') return { kind: 'badType' };
    if (e.code === 'OUT_OF_MEMORY') return { kind: 'memory' };
    if (e.code === 'PARSE_FAILED') return { kind: 'unreadable' };
  }
  return { kind: 'engine' };
}

export const slug = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'data';

export interface StoreDeps {
  engine: EngineClient;
  persistence: Persistence;
  /** Restarts the worker (cancel). */
  restart(): void;
  now?(): Date;
}

export function createSessionStore(deps: StoreDeps) {
  const { engine, persistence } = deps;
  const now = deps.now ?? (() => new Date());
  let state: SessionState = EMPTY;
  const listeners = new Set<() => void>();
  /** The File behind the current session (memory only; the Blob copy lives in IndexedDB). */
  let currentFile: File | null = null;
  let pendingSheetFile: { file: File; origin: FileOrigin } | null = null;
  let version = 0;
  let aborted = false;

  const set = (patch: Partial<SessionState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const progress =
    (kind: BusyKind, step: Busy['step']) => (p: { done: number; total: number | null }) =>
      set({ busy: { kind, step, done: p.done, total: p.total } });
  const bumpKey = () => (state.dataKey = String(++version));

  const options = (profile: Profile) => ({
    name: state.file?.name.replace(/\.[^.]+$/, '') || 'recipe',
    created: now().toISOString(),
    source: {
      kind: state.file?.kind ?? 'csv',
      delimiter: state.file?.kind === 'xlsx' ? null : (state.load?.delimiter ?? ','),
      encoding: state.load?.encoding ?? 'utf-8',
      header_row: state.load?.header_row ?? 1,
      sheet: state.file?.kind === 'xlsx' ? (state.load?.sheet ?? null) : null,
    },
    tokens: healthConfig.tokens.missing,
    fill_median: state.extras.fill_median.filter((c) => profile.columns.some((p) => p.name === c)),
    cap_outliers: state.extras.cap_outliers.filter((c) =>
      profile.columns.some((p) => p.name === c),
    ),
  });

  async function persist(recipe: Recipe | null): Promise<void> {
    if (!currentFile || !state.file || !state.load) return;
    try {
      await persistence.putSession({
        file: currentFile,
        info: state.file,
        load: state.load,
        answers: state.answers,
        extras: state.extras,
        recipe,
      });
    } catch {
      /* storage full or blocked: the session works, it just will not survive a reload */
    }
  }

  // -- loading ------------------------------------------------------------------------------------------------

  async function loadAndProfile(
    file: File,
    origin: FileOrigin,
    kind: FileKind,
    load: SessionRecord['load'],
  ): Promise<void> {
    const loaded = await engine.loadFile(
      {
        bytes: await file.arrayBuffer(),
        file_name: file.name,
        kind,
        ...load,
      },
      { onProgress: progress('load', 'reading') },
    );
    if (loaded.rows === 0 || loaded.columns.length === 0)
      throw new EngineCallError('PARSE_FAILED', 'empty', { empty: true });
    set({ busy: { kind: 'load', step: 'scoring', done: 0, total: null } });
    const profile = await engine.profile(
      { step: null },
      { onProgress: progress('load', 'scoring') },
    );
    currentFile = file;
    bumpKey();
    set({
      stage: 'scored',
      busy: null,
      file: { name: file.name, size: file.size, kind, origin },
      load,
      headerRow: load.header_row,
      profile,
      answers: {},
      extras: { fill_median: [], cap_outliers: [] },
      questions: null,
      draft: null,
      cleanError: false,
      recipe: null,
      cleanProfile: null,
      sheetChoice: null,
      error: null,
      mismatch: null,
      replayNote: null,
    });
    await persist(null);
    if (state.replay) await runReplay(state.replay);
  }

  async function openFile(
    file: File,
    opts: { origin?: FileOrigin; sheet?: string; sampleRows?: number } = {},
  ): Promise<void> {
    const origin = opts.origin ?? 'file';
    const kind = kindOf(file.name);
    aborted = false;
    if (!kind) return set({ error: { kind: 'badType' }, busy: null });
    if (file.size === 0) return set({ error: { kind: 'empty' }, busy: null });
    set({
      busy: { kind: 'load', step: 'reading', done: 0, total: null },
      error: null,
      sheetChoice: null,
    });
    try {
      if (opts.sampleRows) {
        await loadAndProfile(file, origin, kind, {
          delimiter: null,
          encoding: 'utf-8',
          sheet: null,
          header_row: 1,
          sample_rows: opts.sampleRows,
        });
        return;
      }
      set({ busy: { kind: 'load', step: 'checking', done: 0, total: null } });
      const insp = await engine.inspectFile({
        bytes: await file.arrayBuffer(),
        file_name: file.name,
        kind,
      });
      if (kind === 'xlsx' && insp.sheets.length > 1 && !opts.sheet) {
        pendingSheetFile = { file, origin };
        return set({ busy: null, sheetChoice: { sheets: insp.sheets } });
      }
      await loadAndProfile(file, origin, kind, {
        delimiter: insp.delimiter,
        encoding: insp.encoding,
        sheet: kind === 'xlsx' ? (opts.sheet ?? insp.sheets[0] ?? null) : null,
        header_row: insp.header_row,
        sample_rows: null,
      });
    } catch (e) {
      if (aborted) return;
      const empty = e instanceof EngineCallError && e.details?.empty === true;
      // A failed load may have dropped the tables of the previous file, so start from an honest empty state.
      currentFile = null;
      bumpKey();
      set({
        ...EMPTY,
        dataKey: state.dataKey,
        recipes: state.recipes,
        replay: state.replay,
        error: empty ? { kind: 'empty' } : mapError(e),
      });
    }
  }

  async function openDemo(): Promise<void> {
    set({ busy: { kind: 'load', step: 'reading', done: 0, total: null }, error: null });
    const r = await fetchDemoFile();
    if (!r.ok) return set({ busy: null, error: { kind: 'engine' } });
    await openFile(new File([r.text], r.name, { type: 'text/csv' }), { origin: 'demo' });
  }

  async function openSample(
    id: string,
    title: string,
  ): Promise<'ok' | 'rate_limited' | 'unavailable' | 'invalid'> {
    set({ busy: { kind: 'load', step: 'reading', done: 0, total: null }, error: null });
    const r = await loadSample(id);
    if (!r.ok) {
      set({ busy: null });
      return r.reason;
    }
    await openFile(new File([r.csv], `${slug(title)}.csv`, { type: 'text/csv' }), {
      origin: 'sample',
    });
    return 'ok';
  }

  function chooseSheet(sheet: string): Promise<void> {
    const p = pendingSheetFile;
    if (!p) return Promise.resolve();
    return openFile(p.file, { origin: p.origin, sheet });
  }

  function cancel(): void {
    aborted = true;
    deps.restart();
    set({ busy: null, error: null, sheetChoice: null, questions: null });
    // The worker is new and holds no table: reload the current file if there was one.
    if (state.stage !== 'empty' && currentFile) void reloadEngine();
  }

  /** After a worker restart or a reload: put the file back into the engine and replay the saved recipe. */
  async function reloadEngine(): Promise<void> {
    if (!currentFile || !state.load || !state.file) return;
    try {
      await engine.loadFile({
        bytes: await currentFile.arrayBuffer(),
        file_name: currentFile.name,
        kind: state.file.kind,
        ...state.load,
      });
      if (state.stage === 'cleaned' && state.recipe)
        await engine.applyRecipe({ recipe: state.recipe });
      bumpKey();
      set({});
    } catch {
      set({ error: { kind: 'engine' } });
    }
  }

  async function restore(): Promise<void> {
    set({ restoring: true });
    try {
      const [recipes, record] = await Promise.all([
        persistence.listRecipes(),
        persistence.getSession(),
      ]);
      set({ recipes });
      if (!record) return;
      const file = new File([record.file], record.info.name, { type: record.file.type });
      set({ busy: { kind: 'load', step: 'reading', done: 0, total: null } });
      await engine.loadFile({
        bytes: await file.arrayBuffer(),
        file_name: file.name,
        kind: record.info.kind,
        ...record.load,
      });
      const profile = await engine.profile({ step: null });
      currentFile = file;
      let applied: ApplyResult | null = null;
      if (record.recipe) applied = await engine.applyRecipe({ recipe: record.recipe });
      bumpKey();
      set({
        stage: record.recipe ? 'cleaned' : 'scored',
        file: record.info,
        load: record.load,
        headerRow: record.load.header_row,
        profile,
        answers: record.answers,
        extras: record.extras,
        recipe: record.recipe,
        cleanProfile: applied ? applied.profile : null,
      });
    } catch {
      await persistence.clearSession().catch(() => undefined);
    } finally {
      set({ restoring: false, busy: null });
    }
  }

  // -- Auto-Clean ---------------------------------------------------------------------------------------------

  /** Build the recipe from the profile and the answers. Returns the questions still open, or the recipe. */
  function plan(): { ok: true; recipe: Recipe } | { ok: false; questions: Question[] } {
    const profile = state.profile;
    if (!profile) return { ok: false, questions: [] };
    const result = buildAutoCleanRecipe(profile, state.answers, options(profile));
    if (result.ok) return result;
    const questions: Question[] = [
      ...result.needs.date_order.map((column): Question => ({ kind: 'date', column })),
      ...result.needs.number_format.map((column): Question => ({
        kind: 'number',
        column,
        candidates: profile.columns.find((c) => c.name === column)?.number_format?.candidates ?? [
          'en',
          'eu',
        ],
      })),
    ];
    return { ok: false, questions };
  }

  async function startClean(opts: { redirect?: string | null } = {}): Promise<void> {
    if (!state.profile) return;
    const redirect = opts.redirect === undefined ? '/clean' : opts.redirect;
    const p = plan();
    if (!p.ok) return set({ questions: p.questions, draft: null });
    set({
      questions: null,
      cleanError: false,
      busy: { kind: 'clean', step: 'cleaning', done: 0, total: null },
      redirect,
    });
    try {
      const applied =
        p.recipe.steps.length === 0
          ? null
          : await engine.applyRecipe(
              { recipe: p.recipe },
              { onProgress: progress('clean', 'cleaning') },
            );
      const recipe = applied ? withEffectiveSteps(p.recipe, applied) : p.recipe;
      if (!applied) await engine.goToStep({ step: 0 });
      const profile = applied ? applied.profile : state.profile;
      set({
        busy: null,
        draft: { recipe, applied: applied ?? emptyApplied(profile), profile },
      });
    } catch {
      set({ busy: null, cleanError: true });
    }
  }

  function answerQuestion(q: Question, value: string): void {
    if (q.kind === 'date')
      set({
        answers: {
          ...state.answers,
          date_order: { ...state.answers.date_order, [q.column]: value as 'dmy' | 'mdy' | 'text' },
        },
      });
    else
      set({
        answers: {
          ...state.answers,
          number_format: {
            ...state.answers.number_format,
            [q.column]: value as 'en' | 'eu' | 'space' | 'apostrophe' | 'text',
          },
        },
      });
  }

  /** Answers collected: continue to Auto-Clean if nothing else is open. */
  async function finishQuestions(): Promise<void> {
    await persist(null);
    await startClean();
  }

  function closeQuestions(): void {
    set({ questions: null });
    void persist(null);
  }

  /** The person wants to change an answered date order: forget the answer and ask again. */
  async function changeDateOrder(column: string): Promise<void> {
    const { [column]: _dropped, ...rest } = state.answers.date_order ?? {};
    void _dropped;
    set({ answers: { ...state.answers, date_order: rest }, draft: null });
    await startClean({ redirect: null });
  }

  function setExtra(
    kind: 'fill_median' | 'cap_outliers',
    columns: readonly string[],
    on: boolean,
  ): void {
    const cur = new Set(state.extras[kind]);
    for (const c of columns) {
      if (on) cur.add(c);
      else cur.delete(c);
    }
    set({ extras: { ...state.extras, [kind]: [...cur] }, draft: null });
  }

  async function applyClean(): Promise<void> {
    const d = state.draft;
    if (!d) return;
    const recipe = state.recipe?.dashboard
      ? { ...d.recipe, dashboard: state.recipe.dashboard }
      : d.recipe;
    bumpKey();
    set({
      stage: 'cleaned',
      recipe,
      cleanProfile: d.profile,
      draft: null,
      notice: { kind: 'cleaned', score: d.profile.health.score },
    });
    await persist(recipe);
  }

  async function undoClean(): Promise<void> {
    try {
      await engine.goToStep({ step: 0 });
    } catch {
      /* the engine still holds step 0; a failed switch leaves the data as it was */
    }
    bumpKey();
    set({
      stage: 'scored',
      recipe: null,
      cleanProfile: null,
      draft: null,
      notice: { kind: 'undone' },
    });
    await persist(null);
  }

  function setDashboardSpec(spec: DashboardSpec): void {
    const r = state.recipe;
    if (!r) return;
    const recipe = { ...r, dashboard: spec };
    set({ recipe });
    void persist(recipe);
  }

  // -- recipes ------------------------------------------------------------------------------------------------

  async function refreshRecipes(): Promise<void> {
    set({ recipes: await persistence.listRecipes().catch(() => state.recipes) });
  }

  async function saveRecipe(name: string): Promise<SavedRecipe | null> {
    const r = state.recipe;
    if (!r) return null;
    const clean = name.trim().slice(0, 120) || r.name;
    const saved: SavedRecipe = {
      id: `r-${slug(clean)}`,
      name: clean,
      saved: now().toISOString(),
      recipe: { ...r, name: clean },
    };
    await persistence.putRecipe(saved);
    if (typeof navigator !== 'undefined')
      void navigator.storage?.persist?.().catch(() => undefined);
    await refreshRecipes();
    return saved;
  }

  async function importRecipe(recipe: Recipe): Promise<void> {
    const saved: SavedRecipe = {
      id: `r-${slug(recipe.name)}`,
      name: recipe.name,
      saved: now().toISOString(),
      recipe,
    };
    await persistence.putRecipe(saved);
    await refreshRecipes();
  }

  async function deleteRecipe(id: string): Promise<void> {
    await persistence.deleteRecipe(id);
    await refreshRecipes();
  }

  const chooseReplay = (r: SavedRecipe | null) =>
    set({ replay: r, mismatch: null, replayNote: null });

  /** Replay (docs/ux/03 section 5): schema check, then apply. Never silent about a mismatch or a date conflict. */
  async function runReplay(saved: SavedRecipe, recipe: Recipe = saved.recipe): Promise<void> {
    try {
      const check = await engine.checkSchema({ recipe });
      if (check.needs_date_order.length > 0 || check.needs_number_format.length > 0) {
        set({
          replay: null,
          replayNote: {
            kind: 'dates',
            columns: [...check.needs_date_order, ...check.needs_number_format],
          },
        });
        return;
      }
      if (!check.matches) {
        set({
          mismatch: {
            name: saved.name,
            missing: check.missing,
            extra: check.extra,
            renames: check.rename_suggestions,
          },
        });
        return;
      }
      set({ busy: { kind: 'clean', step: 'cleaning', done: 0, total: null } });
      const applied = await engine.applyRecipe(
        { recipe },
        { onProgress: progress('clean', 'cleaning') },
      );
      const effective = withEffectiveSteps(recipe, applied);
      set({
        busy: null,
        replay: null,
        mismatch: null,
        replayNote: { kind: 'applied', name: saved.name },
        draft: { recipe: effective, applied, profile: applied.profile },
        redirect: '/clean',
      });
    } catch {
      set({ busy: null, cleanError: true, replay: null });
    }
  }

  async function useSuggestedRenames(): Promise<void> {
    const rep = state.replay;
    const m = state.mismatch;
    if (!rep || !m) return;
    const recipe: Recipe = recipeSchema.parse({
      ...rep.recipe,
      source: { ...rep.recipe.source, column_map: m.renames },
    });
    set({ mismatch: null });
    await runReplay(rep, recipe);
  }

  const dropReplay = () => set({ replay: null, mismatch: null });

  // -- misc -----------------------------------------------------------------------------------------------------

  async function deleteAll(): Promise<void> {
    deps.restart();
    currentFile = null;
    pendingSheetFile = null;
    await persistence.clearAll().catch(() => undefined);
    bumpKey();
    set({ ...EMPTY, dataKey: state.dataKey, notice: { kind: 'deleted' } });
  }

  const dismissNotice = () => set({ notice: null });
  const consumeRedirect = () => set({ redirect: null });
  const clearError = () => set({ error: null });
  const reset = () => {
    currentFile = null;
    void persistence.clearSession().catch(() => undefined);
    bumpKey();
    set({ ...EMPTY, dataKey: state.dataKey, recipes: state.recipes });
  };
  const setBusy = (busy: Busy | null) => set({ busy });

  return {
    getState: () => state,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    actions: {
      openFile,
      openDemo,
      openSample,
      chooseSheet,
      cancel,
      restore,
      startClean,
      changeDateOrder,
      answerQuestion,
      finishQuestions,
      closeQuestions,
      setExtra,
      applyClean,
      undoClean,
      setDashboardSpec,
      saveRecipe,
      importRecipe,
      deleteRecipe,
      chooseReplay,
      useSuggestedRenames,
      dropReplay,
      deleteAll,
      dismissNotice,
      consumeRedirect,
      clearError,
      reset,
      setBusy,
      retrySample: (file: File) => openFile(file, { sampleRows: SAMPLE_ROWS }),
    },
    limits: () =>
      SIZE_LIMITS[detectDevice(typeof navigator === 'undefined' ? '' : navigator.userAgent)],
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;
export type SessionActions = SessionStore['actions'];

function emptyApplied(profile: Profile): ApplyResult {
  return { steps: [], sql: '', profile };
}
