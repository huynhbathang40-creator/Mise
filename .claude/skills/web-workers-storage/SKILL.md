---
name: web-workers-storage
description: "Web Workers and browser storage for Mise: worker messaging, transferables, IndexedDB, OPFS, storage.persist and eviction."
when_to_use: "Use when moving work off the main thread or storing recipes, files or state locally."
user-invocable: false
---

# Web Workers and browser storage

- **One engine worker** owns DuckDB-WASM and SheetJS. Expose an async API (Comlink): `loadFile`,
  `profile`, `applyRecipe`, `query(sqlName, params)`, `exportKit`. Report progress events.
- Transfer `ArrayBuffer`s (zero-copy); never post huge row arrays to the UI — post aggregates.
- Cancel long work with an `AbortSignal`-style message; terminate and re-create the worker on OOM.
- **IndexedDB** (`idb`): recipes, dashboard specs, settings, last session pointer. Small and durable.
- **OPFS** (`navigator.storage.getDirectory()`): optional large working copies and DuckDB spill
  (`opfs://`); clear on "Delete my data".
- Call `navigator.storage.persist()` after install or first recipe save; show
  `navigator.storage.estimate()` in settings.
- Safari can evict storage for sites unused for a while; home-screen apps are treated separately
  *(verify current WebKit policy)*. Recipes can always be exported as `.mise.json`.
- Nothing in storage is ever synced to a server. Provide a one-tap "Delete all local data".
