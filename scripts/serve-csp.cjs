// Tiny static server for local testing with the production CSP from vercel.json.
// Usage: node scripts/serve-csp.cjs [port=8124] [root=repo]   (or require() and call start())
const http = require('http');
const fs = require('fs');
const path = require('path');

const repo = path.join(__dirname, '..');
const csp = JSON.parse(fs.readFileSync(path.join(repo, 'vercel.json'), 'utf8'))
  .headers[0].headers.find((h) => h.key === 'Content-Security-Policy').value;
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};

function start(port = 8124, root = repo) {
  root = path.resolve(root);
  const server = http.createServer((req, res) => {
    let file = path.join(root, decodeURIComponent(req.url.split('?')[0]));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    if (file.endsWith(path.sep)) file += 'index.html';
    fs.readFile(file, (err, body) => {
      if (err) { res.writeHead(404, { 'Content-Security-Policy': csp }); return res.end(); }
      res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Content-Security-Policy': csp, 'Cache-Control': 'no-cache' });
      res.end(body);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

module.exports = { start, csp };
if (require.main === module) {
  const port = +(process.argv[2] || 8124);
  start(port, process.argv[3] || repo).then((s) => console.log('serving with production CSP on http://localhost:' + s.address().port));
}
