// Copies the static site into dist/ for Vercel (no bundling needed).
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
const include = ['index.html', 'manifest.webmanifest', 'css', 'js', 'data', 'vendor', 'img'];
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out);
for (const item of include) fs.cpSync(path.join(root, item), path.join(out, item), { recursive: true });
console.log('dist/ ready:', include.join(', '));
