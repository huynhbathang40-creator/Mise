// Per-session engine state (ADR 0002: the worker owns every table). Plain data, so handlers are testable in Node.
import type { HealthScoreConfig } from '../contracts/health-config.ts';
import type { Profile } from '../contracts/profile.ts';
import type { Recipe, RecipeStep } from '../contracts/recipe.ts';
import type { EngineDb } from './duckdb.ts';
import type { DeviceClass } from './ingest/limits.ts';
import type { XlsxRunner } from './ingest/xlsx-runner.ts';

export interface ColMeta {
  name: string;
  /** DuckDB type of the column in the step table (`VARCHAR`, `BIGINT`, `DECIMAL(6,2)`, `DATE`...). */
  type: string;
  /** A column Mise added (`is_outlier_*`): never scored, never profiled as the file's own. */
  added: boolean;
}

export interface StepMeta {
  /** The step table, or null once it was dropped to save memory (only step 0, the current and the previous stay). */
  table: string | null;
  columns: ColMeta[];
  rows: number;
}

export type LoadedSource = Pick<Recipe['source'], 'kind' | 'delimiter' | 'encoding' | 'header_row' | 'sheet'>;

export interface Loaded {
  file_name: string;
  source: LoadedSource;
  sample_rows: number | null;
  /** Names that came from a blank or repeated header cell (structure problems, docs/02). */
  header_problems: string[];
  /** Excel error cells that were written as NULL (reported, never hidden). */
  error_cells: number;
}

export interface Session {
  loaded: Loaded | null;
  /** Index = step number; 0 is the loaded file. */
  steps: StepMeta[];
  current: number;
  /** The effective steps that built `steps[1..]` (what actually ran, ADR 0007 change two). */
  effective: RecipeStep[];
  profiles: Map<number, Profile>;
}

export function newSession(): Session {
  return { loaded: null, steps: [], current: 0, effective: [], profiles: new Map() };
}

/** Everything a method gets (build contract §3: method files fill stubs through this one shape). */
export interface MethodContext {
  db: EngineDb;
  session: Session;
  config: HealthScoreConfig;
  device: DeviceClass;
  /** Where Excel files are parsed (a fresh worker per file in the browser; tests may pass their own). */
  xlsx?: XlsxRunner;
  progress(stage: string, done: number, total: number | null): void;
}

export const isText = (c: ColMeta) => c.type === 'VARCHAR';
