// Tiny static server: /node_modules/* from this folder, everything else from the repo root.
const http = require('http'), fs = require('fs'), path = require('path');
const REPO = path.resolve(__dirname, '../..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.cjs': 'text/javascript',
  '.wasm': 'application/wasm', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.csv': 'text/csv', '.svg': 'image/svg+xml' };
module.exports = (port, extraHeaders = {}) => http.createServer((req, res) => {
  const p = decodeURIComponent(req.url.split('?')[0]);
  let f = p.startsWith('/node_modules/') ? path.join(__dirname, p) : path.join(REPO, p);
  if (!f.startsWith(REPO)) { res.writeHead(403); return res.end(); }
  if (p.endsWith('/')) f += 'index.html';
  fs.readFile(f, (e, d) => {
    if (e) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', ...extraHeaders });
    res.end(d);
  });
}).listen(port);
