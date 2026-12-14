// Copies the static site into dist/ for Vercel (no bundling needed).
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
// data/ is copied whole, so data/meta.json (footer "Places data updated") ships too.
const include = ['index.html', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml', 'sw.js', 'css', 'js', 'data', 'vendor', 'img'];
// Don't wipe dist/: with an api/ directory Vercel can run this step while another
// builder is still streaming dist/ files, and deleting them mid-read failed the
// build (ENOENT dist/data/fun/*.json). Overwrite in place instead.
fs.mkdirSync(out, { recursive: true });
for (const item of include) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });

// Service worker: a version per deploy (busts the old cache) and the precache
// list taken from the files actually shipped.
function version() {
  const sha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (sha) return sha.slice(0, 7) + '-' + Date.now().toString(36);
  try { return execSync('git rev-parse --short HEAD', { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() + '-' + Date.now().toString(36); }
  catch (e) { return 'b' + Date.now().toString(36); }
}
function list(dir, keep) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((d) => {
    const rel = dir + '/' + d.name;
    return d.isDirectory() ? list(rel, keep) : keep(d.name) ? [rel] : [];
  });
}
const shell = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css']
  .concat(list('js', (n) => n.endsWith('.js')))
  .concat(list('vendor', (n) => /\.(js|css|png|svg)$/.test(n)))
  .concat(list('img', (n) => n.startsWith('favicon') || n === 'icon.svg' || n === 'promo-thumb.jpg'))
  .concat(['data/subway.json', 'data/meta.json', 'data/chains.json', 'data/venues.json']);
const swPath = path.join(out, 'sw.js');
const v = version();
let sw = fs.readFileSync(swPath, 'utf8');
const before = sw;
sw = sw.replace(/^const VERSION = .*;$/m, 'const VERSION = ' + JSON.stringify(v) + ';')
  .replace(/^const SHELL = \[[\s\S]*?\n\];$/m, 'const SHELL = ' + JSON.stringify(shell) + ';');
if (sw === before || !sw.includes(JSON.stringify(v)) || !sw.includes('"js/app.js"')) throw new Error('sw.js: VERSION/SHELL placeholders not found');
fs.writeFileSync(swPath, sw);
console.log('dist/ ready:', include.join(', '), '| sw.js version', v, '|', shell.length, 'files precached');
