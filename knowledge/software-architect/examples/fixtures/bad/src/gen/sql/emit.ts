import * as duckdb from '@duckdb/duckdb-wasm';      // emitters never touch DuckDB
import { store } from '../../app/store';            // ...nor app state
export const header = () => `-- generated ${Date.now()} ${Math.random()}`; // not deterministic: goldens break
void duckdb; void store;
