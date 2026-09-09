/* Run: node scripts/test-spinner-parity.cjs */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('C:/Users/BitAltas/AppData/Local/OpenAI/Codex/runtimes/cua_node/b474a88d5d105afa/bin/node_modules/playwright');

const root = path.resolve(__dirname, '..');
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/nyc-core.js', ['nyc-core.js', 'text/javascript; charset=utf-8']],
  ['/nyc-map-adapter.js', ['nyc-map-adapter.js', 'text/javascript; charset=utf-8']],
  ['/nyc-room-adapter.js', ['nyc-room-adapter.js', 'text/javascript; charset=utf-8']],
  ['/nyc-route-adapter.js', ['nyc-route-adapter.js', 'text/javascript; charset=utf-8']]
]);

async function main() {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert(source.includes('requestAnimationFrame(frame)'), 'spinner must animate with requestAnimationFrame');
  assert(source.includes("prefers-reduced-motion: reduce"), 'spinner must honor reduced motion');
  assert(source.includes('app.names.length<8'), 'spinner must cap names at eight');
  assert(source.includes('spin-decision'), 'spinner must have a custom decision title');
  assert(source.includes('aria-busy'), 'spinner must expose busy state');

  const server = http.createServer((req, res) => {
    const asset = assets.get(new URL(req.url, 'http://localhost').pathname);
    if (!asset) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('content-type', asset[1]); res.setHeader('cache-control', 'no-store');
    res.end(fs.readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    await page.locator('[data-open="spinner"]').click();
    assert.equal(await page.locator('#spin-names .name-chip').count(), 0, 'spinner starts empty');
    await page.locator('#spin-decision').fill('Who gets the bill?', { timeout: 2000 });
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
      await page.locator('#spin-name').fill(name, { timeout: 2000 });
      await page.locator('#add-name').click({ timeout: 2000 });
    }
    assert.equal(await page.locator('#spin-names .name-chip').count(), 8, 'spinner caps at eight names');
    assert.equal(await page.locator('#add-name').isDisabled(), true, 'add button disables at the cap');
    await page.locator('#spin-name').fill('I');
    assert.equal(await page.locator('#add-name').isDisabled(), true, 'ninth name remains blocked');
    await page.locator('[data-name-del="7"]').click();
    assert.equal(await page.locator('#spin-names .name-chip').count(), 7, 'remove deletes only the selected name');
    await page.locator('#spin-name').fill('H'); await page.locator('#add-name').click();
    await page.locator('#spin').click();
    assert.equal(await page.locator('#spin').getAttribute('aria-busy'), 'true', 'spin exposes busy state');
    await page.waitForFunction(() => document.querySelector('#spin').getAttribute('aria-busy') === 'false', null, { timeout: 1000 });
    assert.match(await page.locator('#winner').textContent(), /^Who gets the bill\?: /, 'winner uses the custom decision title');
    assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join(' | ')}`);
    console.log(JSON.stringify({ ok: true, checks: 10 }));
  } finally {
    await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
