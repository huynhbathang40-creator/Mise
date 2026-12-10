// Typed-by-contract RPC over postMessage. In the app this is src/engine/client.ts.
export function createClient(worker) {
  let next = 1;
  const pending = new Map();
  worker.addEventListener('message', (e) => {
    const { id, ok, result, error } = e.data;
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    ok ? p.resolve(result) : p.reject(Object.assign(new Error(error.message), { name: error.name }));
  });
  return {
    call(method, params, transfer = []) {
      const id = next++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, method, params }, transfer);
      });
    },
    pendingCount: () => pending.size,
  };
}
