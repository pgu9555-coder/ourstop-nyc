/* Build the static files consumed by Vercel's outputDirectory. */
'use strict';

const fs = require('fs');
const path = require('path');
const { SITE_ASSETS } = require('./site-assets.cjs');
require('./verify-supabase-vendor.cjs');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const assets = [...new Set(SITE_ASSETS.map(asset => asset.source))];

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
for (const asset of assets) {
  const target = path.join(dist, asset);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(root, asset), target);
}
console.log(`Built Vercel static output in ${dist}.`);
