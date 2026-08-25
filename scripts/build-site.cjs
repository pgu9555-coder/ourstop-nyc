/* Build the static Pintu NYC preview as a self-contained Cloudflare Worker. */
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
  '/nyc-fairness.js': { body: read('nyc-fairness.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  '/nyc-transit.js': { body: read('nyc-transit.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  '/pintu-app.js': { body: read('pintu-app.js'), type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  '/data/nyc-subway-graph.json': { body: read('data/nyc-subway-graph.json'), type: 'application/json; charset=utf-8', cache: 'public, max-age=3600' },
  '/manifest.webmanifest': { body: read('manifest.webmanifest'), type: 'application/manifest+json; charset=utf-8', cache: 'public, max-age=3600' },
  '/assets/pintu-mark.svg': { body: read('assets/pintu-mark.svg'), type: 'image/svg+xml; charset=utf-8', cache: 'public, max-age=86400' },
};

const worker = `const FILES = ${JSON.stringify(files)};

const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
  'content-security-policy': "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com; connect-src 'self' https://geosearch.planninglabs.nyc https://overpass-api.de; img-src 'self' data: https://unpkg.com https://*.tile.openstreetmap.org; font-src 'self' data:",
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
console.log('Built Pintu NYC Sites bundle in dist/.');
