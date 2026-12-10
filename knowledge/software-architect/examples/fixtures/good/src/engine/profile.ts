import * as duckdb from '@duckdb/duckdb-wasm';
import type { Profile } from './types';
export async function profile(db: duckdb.AsyncDuckDB): Promise<Profile> { return { rows: 0 } as Profile; }
