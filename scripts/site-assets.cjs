/* Single source of truth for the static site resources served by the worker. */
const fs = require('fs');
const path = require('path');

const SITE_ASSETS = Object.freeze([
  Object.freeze({ source: 'index.html', route: '/', type: 'text/html; charset=utf-8', cache: 'no-cache' }),
  Object.freeze({ source: 'index.html', route: '/index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }),
  Object.freeze({ source: 'nyc-core.js', route: '/nyc-core.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' }),
  Object.freeze({ source: 'nyc-map-adapter.js', route: '/nyc-map-adapter.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' }),
  Object.freeze({ source: 'nyc-route-adapter.js', route: '/nyc-route-adapter.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' }),
  Object.freeze({ source: 'nyc-room-adapter.js', route: '/nyc-room-adapter.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' }),
  Object.freeze({ source: 'nyc-auth-adapter.js', route: '/nyc-auth-adapter.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=300' }),
  Object.freeze({ source: 'vendor/supabase.js', route: '/vendor/supabase.js', type: 'text/javascript; charset=utf-8', cache: 'public, max-age=31536000, immutable' }),
]);

function resolveSource(root, source) {
  if (typeof source !== 'string' || !source || path.isAbsolute(source) || source.includes('\\')) {
    throw new Error(`Invalid site asset source: ${source}`);
  }

  const resolvedRoot = path.resolve(root);
  const resolvedSource = path.resolve(resolvedRoot, source);
  const relative = path.relative(resolvedRoot, resolvedSource);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`Site asset source must stay inside the site root: ${source}`);
  }

  let stats;
  try {
    stats = fs.statSync(resolvedSource);
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      throw new Error(`Site asset source does not exist: ${source}`);
    }
    throw error;
  }
  if (!stats.isFile()) {
    throw new Error(`Site asset source is not a file: ${source}`);
  }
  return resolvedSource;
}

function validateRoute(route) {
  if (
    typeof route !== 'string'
    || !route.startsWith('/')
    || route.includes('\\')
    || route.includes('?')
    || route.includes('#')
    || path.posix.normalize(route) !== route
  ) {
    throw new Error(`Invalid site asset route: ${route}`);
  }
}

function loadSiteAssets(root, assets = SITE_ASSETS) {
  const files = Object.create(null);
  const routes = new Set();
  for (const asset of assets) {
    if (!asset || typeof asset.type !== 'string' || !asset.type || typeof asset.cache !== 'string' || !asset.cache) {
      throw new Error('Site asset entries require source, route, type, and cache values.');
    }
    validateRoute(asset.route);
    if (routes.has(asset.route)) throw new Error(`Duplicate site asset route: ${asset.route}`);
    routes.add(asset.route);

    files[asset.route] = {
      body: fs.readFileSync(resolveSource(root, asset.source), 'utf8'),
      type: asset.type,
      cache: asset.cache,
    };
  }
  return files;
}

module.exports = { SITE_ASSETS, loadSiteAssets };
