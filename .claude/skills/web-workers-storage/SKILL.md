---
name: web-workers-storage
description: "Web Workers and browser storage for Mise: worker messaging, transferables, IndexedDB, OPFS, storage.persist and eviction."
when_to_use: "Use when moving work off the main thread or storing recipes, files or state locally."
user-invocable: false
---

# Web Workers and browser storage

- **One engine worker** (`src/engine/worker.ts`) owns DuckDB-WASM and SheetJS (ADR 0002). Typed RPC, not Comlink:
  request `{v: 1, id, method, params}`, any number of `{id, progress}` messages, then exactly one
  `{id, ok: true, result}` or `{id, ok: false, error: {code, message, details}}`. Methods: `init`, `inspectFile`,
  `loadFile`, `profile`, `previewRows` (≤ 200 rows), `checkSchema`, `applyRecipe`, `goToStep`, `aggregate`,
  `insightFacts`, `buildKit`, `dispose`, `reset`. Closed error list incl. `NEEDS_DATE_ORDER` (D13) and `OUT_OF_MEMORY`.
- Transfer `ArrayBuffer`s (zero-copy); never post huge row arrays to the UI — post aggregates.
- **No in-place cancel:** cancel = terminate the worker, start a new one, reload the file, replay the saved recipe.
  Keep only the current and previous step tables; save the recipe to IndexedDB after every step.
- **IndexedDB** (`idb`): recipes, dashboard specs, settings, last session pointer. Small and durable.
- **OPFS** (`navigator.storage.getDirectory()`): optional large working copies and DuckDB spill
  (`opfs://`); clear on "Delete my data".
- Call `navigator.storage.persist()` after install or first recipe save; show
  `navigator.storage.estimate()` in settings.
- Safari can evict storage for sites unused for a while; home-screen apps are treated separately
  *(verify current WebKit policy)*. Recipes can always be exported as `.mise.json`.
- Nothing in storage is ever synced to a server. Provide a one-tap "Delete all local data".
