// Engine worker stand-in: counts rows and columns of a CSV without sending the data back.
const methods = {
  async profile({ name, bytes }) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
    const lines = text.split(/\r?\n/).filter((l) => l.length);
    const cols = lines[0].split(',').length;
    return { name, rows: lines.length - 1, cols, receivedBytes: bytes.byteLength }; // aggregates only
  },
  async fail() { throw new TypeError('Unsupported file type'); },
};
self.addEventListener('message', async (e) => {
  const { id, method, params } = e.data;
  try {
    if (!Object.hasOwn(methods, method)) throw new Error(`Unknown method ${method}`);
    self.postMessage({ id, ok: true, result: await methods[method](params) });
  } catch (err) {
    self.postMessage({ id, ok: false, error: { name: err.name, message: err.message } }); // no stack
  }
});
