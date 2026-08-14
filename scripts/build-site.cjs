/* Build the static Midlane preview as a self-contained Cloudflare Worker. */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const serverDir = path.join(dist, 'server');
const hostingDir = path.join(dist, '.openai');

const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const files = {
  '/': { body: read('index.html'), type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/index.html': { body: read('index.html'), type: 'text/html; charset=utf-8', cache: 'no-cache' },
  '/nyc-core.js': { body: read('nyc-core.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  '/nyc-map-adapter.js': { body: read('nyc-map-adapter.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
};

const worker = `const FILES = ${JSON.stringify(files)};

const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
};

export default {
  async fetch(request) {
    const method = request.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method not allowed', {
        status: 405,
        headers: { ...securityHeaders, allow: 'GET, HEAD' },
      });
    }

    const pathname = new URL(request.url).pathname;
    const asset = FILES[pathname];
    if (!asset) {
      return new Response('Not found', { status: 404, headers: securityHeaders });
    }

    return new Response(method === 'HEAD' ? null : asset.body, {
      status: 200,
      headers: {
        ...securityHeaders,
        'content-type': asset.type,
        'cache-control': asset.cache,
      },
    });
  },
};
`;

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(serverDir, { recursive: true });
fs.mkdirSync(hostingDir, { recursive: true });
fs.writeFileSync(path.join(serverDir, 'index.js'), worker, 'utf8');
fs.copyFileSync(path.join(root, '.openai', 'hosting.json'), path.join(hostingDir, 'hosting.json'));
console.log('Built Midlane NYC Sites bundle in dist/.');
