// The engine worker (ADR 0002): a module worker that owns DuckDB-WASM and every table for the session. The app talks to
// it only through `src/app/engine-client.ts`. No network, no React. Cancel = terminate this worker and start a new one.
import { createHandler } from './handler.ts';
import { openBrowserDb } from './duckdb.ts';
import { detectDevice } from './ingest/limits.ts';

const handler = createHandler({
  openDb: openBrowserDb,
  device: detectDevice(typeof navigator === 'undefined' ? '' : navigator.userAgent),
});

self.onmessage = (event: MessageEvent<unknown>) => {
  void handler
    .handle(event.data, (progress) => self.postMessage(progress))
    .then(({ response, transfer }) => self.postMessage(response, { transfer }));
};
