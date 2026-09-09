/* Run: node scripts/test-poi-category-ui.cjs */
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

function place(id, name, category, index) {
  return { id, name, category, type: category, address: `${index} Main Street, NYC`, lat: 40.73 + index / 1000, lng: -74 + index / 1000, distance: String(index / 10), distanceMeters: index * 100, phone: '', rating: null, price: '', website: '', openingHours: '', cuisine: '', mapsUrl: `https://www.google.com/maps/search/?api=1&query=40.73,-74` };
}

const results = {
  all: [place('all-1', 'All place', 'restaurant', 1)],
  food: [place('food-1', 'Food place', 'restaurant', 1)],
  coffee: [place('coffee-1', 'Coffee place', 'cafe', 1)],
  shopping: [place('shop-1', 'Shopping place', 'shopping_mall', 1)],
  things: [place('thing-1', 'Things place', 'museum', 1)]
};

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert(source.includes("MidlaneNYCMap.nearby(center.lat,center.lng,'all')"), 'midpoint calculation must load the complete nearby set');
  assert(source.includes("MidlaneNYCMap.nearby(center.lat,center.lng,selected)"), 'filter requests must carry the selected category');
  const server = http.createServer((req, res) => {
    const asset = assets.get(new URL(req.url, 'http://localhost').pathname);
    if (!asset) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('content-type', asset[1]); res.setHeader('cache-control', 'no-store');
    res.end(fs.readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const requests = [];
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/places/nearby', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const category = body.category || 'legacy';
    requests.push(category);
    if (category === 'coffee') { await wait(100); }
    if (category === 'shopping') { await wait(10); }
    if (category === 'things') {
      await route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ code: 'PLACES_UPSTREAM_ERROR' }) });
      return;
    }
    const key = category === 'legacy' ? 'all' : category;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements: results[key], category: key, group: key }) });
  });
  await page.route('**/api/routes/compare', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const candidates = (body.candidates || []).map(candidate => ({ id: candidate.id, taxi: (body.origins || []).map(() => ({ minutes: 12, estimate: { low: 16, high: 23 } })), subway: (body.origins || []).map(() => ({ minutes: 18, transfers: 1, lines: ['A'] })) }));
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ provider: 'fixture', candidates }) });
  });
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-open="midpoint"]').click();
    await page.locator('#places input').first().evaluate(input => { input.value = 'Times Square'; input.dataset.lat = '40.758'; input.dataset.lng = '-73.9855'; });
    await page.locator('#add-place').click();
    await page.locator('#places input').last().evaluate(input => { input.value = 'Wall Street'; input.dataset.lat = '40.706'; input.dataset.lng = '-74.009'; });
    await page.locator('#calculate').click();
    await page.waitForSelector('#pois .poi-card');
    assert.equal(requests[0], 'all', 'initial calculation must request all nearby categories');
    await page.locator('[data-poi-filter="coffee"]').click();
    await page.locator('[data-poi-filter="shopping"]').click();
    await page.waitForFunction(() => document.querySelector('#pois .poi-card .poi-name')?.textContent === 'Shopping place');
    await wait(130);
    assert.equal(await page.locator('#pois .poi-card .poi-name').first().textContent(), 'Shopping place', 'stale coffee response must not overwrite newer shopping results');
    assert.deepEqual(requests.slice(0, 3), ['all', 'coffee', 'shopping']);
    await page.locator('[data-poi-filter="things"]').click();
    await page.waitForFunction(() => document.querySelector('#poi-filter-status')?.textContent.includes('Showing previous results'));
    assert.equal(await page.locator('#pois .poi-card .poi-name').first().textContent(), 'Shopping place', 'failed category request must preserve previous data');
    assert.equal(await page.locator('[data-poi-filter="shopping"]').getAttribute('class').then(value => value.includes('active')), true, 'failure must restore previous active filter');
    assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join(' | ')}`);
    console.log(JSON.stringify({ ok: true, checks: 7, requests }));
  } finally {
    await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
