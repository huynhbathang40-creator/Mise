# Web Workers: postMessage and transferable objects

Sources (retrieved 2026-12-10):
- MDN, Worker.postMessage(): https://developer.mozilla.org/en-US/docs/Web/API/Worker/postMessage
  (last modified 2026-04-13)
- MDN, Transferable objects: https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API/Transferable_objects

## postMessage
- `worker.postMessage(message)`, `postMessage(message, transfer)`, `postMessage(message, { transfer })`.
- `message` is copied with the **structured clone** algorithm (cycles OK; functions, DOM nodes and
  class prototypes are not). It's mandatory: pass `null` explicitly if there is nothing to send.
- One object per call: wrap several values in an object/array.
- The worker replies with `self.postMessage` (DedicatedWorkerGlobalScope); the main thread gets
  `message` events with the payload in `event.data`.

## Transferables
- Transferring **moves** ownership: zero-copy for `ArrayBuffer`. After transfer the sender's buffer
  has `byteLength` **0** and reading/writing it throws.
- Typed arrays (`Uint8Array`) are serializable but **not** transferable: put the typed array in
  the message and its **`.buffer`** in the transfer list.
- The transfer list only says *how* to send; the object must also be inside `message`, or the
  receiver never gets it (while the sender's copy is still detached).
- Transferable types include `ArrayBuffer`, `MessagePort`, `ReadableStream`, `TransformStream`,
  `OffscreenCanvas`, `ImageBitmap`. `structuredClone(x, { transfer: [...] })` works the same way.

## Mise rules
- File bytes go to the DuckDB worker as a transferred `ArrayBuffer` (50 MB CSVs would double memory
  if copied). Keep a `File` reference if you need to re-read, not the detached buffer.
- Every request carries an `id`; the worker answers `{id, ok, result | error}`. Results the UI
  needs are small aggregates (row counts, profiles), never the full table.
- Errors cross the boundary as plain `{name, message}`, not `Error` objects with stack-trace data.
- The worker must not call `fetch` to anything except same-origin assets (CSP `connect-src 'self'`).
