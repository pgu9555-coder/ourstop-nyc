/* Single source of truth for the files exposed by the static Pintu NYC build. */
const fs = require('fs');
const path = require('path');

const ASSET_MANIFEST = Object.freeze([
  { route: '/', source: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' },
  { route: '/index.html', source: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' },
  { route: '/nyc-core.js', source: 'nyc-core.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/nyc-map-adapter.js', source: 'nyc-map-adapter.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/nyc-fairness.js', source: 'nyc-fairness.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/nyc-transit.js', source: 'nyc-transit.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/pintu-tools.js', source: 'pintu-tools.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/pintu-app.js', source: 'pintu-app.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' },
  { route: '/data/nyc-subway-graph.json', source: 'data/nyc-subway-graph.json', type: 'application/json; charset=utf-8', cache: 'public, max-age=3600' },
  { route: '/manifest.webmanifest', source: 'manifest.webmanifest', type: 'application/manifest+json; charset=utf-8', cache: 'public, max-age=3600' },
  { route: '/assets/pintu-mark.svg', source: 'assets/pintu-mark.svg', type: 'image/svg+xml; charset=utf-8', cache: 'public, max-age=86400' },
]);

function readSiteAssets(root) {
  const files = {};
  for (const asset of ASSET_MANIFEST) {
    const sourcePath = path.join(root, asset.source);
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Missing hosted asset: ${asset.source} (for ${asset.route})`);
    }
    files[asset.route] = {
      body: fs.readFileSync(sourcePath, 'utf8'),
      type: asset.type,
      cache: asset.cache,
    };
  }
  return files;
}

module.exports = { ASSET_MANIFEST, readSiteAssets };
