// Copies the static site into dist/ for Vercel (no bundling needed).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
// data/ is copied whole, so data/meta.json (footer "Places data updated") ships too.
const include = ['index.html', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml', 'css', 'js', 'data', 'vendor', 'img'];
// Don't wipe dist/: with an api/ directory Vercel can run this step while another
// builder is still streaming dist/ files, and deleting them mid-read failed the
// build (ENOENT dist/data/fun/*.json). Overwrite in place instead.
fs.mkdirSync(out, { recursive: true });
for (const item of include) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
console.log('dist/ ready:', include.join(', '));
