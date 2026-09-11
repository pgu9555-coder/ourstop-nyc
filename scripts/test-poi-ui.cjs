/* Run: node scripts/test-poi-ui.cjs */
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

const primaryPlaces = [
  { id: 'cafe-1', name: 'Hudson Coffee', address: '10 Hudson Street, Manhattan', category: 'cafe', type: 'cafe', lat: 40.7321, lng: -73.9973, distance: '0.1', distanceMeters: 160, phone: '+1 212 555 0101', rating: 4.8, price: '$$', website: 'https://hudson.example/', openingHours: 'Mo-Su 07:00-20:00', cuisine: 'coffee_shop', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.7321%2C-73.9973' },
  { id: 'food-1', name: 'Canal Deli', address: 'Canal Street, Manhattan', category: 'restaurant', type: 'restaurant', lat: 40.7325, lng: -73.9973, distance: '0.2', distanceMeters: 320, phone: '', rating: 4.3, price: '$', website: '', openingHours: '', cuisine: 'sandwich', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.7325%2C-73.9973' },
  { id: 'mall-1', name: 'Westfield', address: '185 Greenwich Street, Manhattan', category: 'shopping_mall', type: 'shopping_mall', lat: 40.733, lng: -73.9973, distance: '0.4', distanceMeters: 640, phone: '', rating: null, price: '', website: '', openingHours: '', cuisine: '', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.733%2C-73.9973' },
  { id: 'museum-1', name: 'City Gallery', address: 'Broadway, Manhattan', category: 'museum', type: 'museum', lat: 40.734, lng: -73.9973, distance: '0.5', distanceMeters: 800, phone: '', rating: null, price: '', website: '', openingHours: '', cuisine: '', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.734%2C-73.9973' }
];
const highlightPlaces = [
  { id: 'nearby-1', name: 'Little Bakery', address: '12 Hudson Street', category: 'bakery', type: 'bakery', lat: 40.7142, lng: -74.0061, distance: '0.0', distanceMeters: 25, phone: '', rating: 4.5, price: '$', website: '', openingHours: '', cuisine: 'bakery', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.7142%2C-74.0061' }
];

async function main() {
  const source = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert(!source.includes("addEventListener('touchstart'"), 'food cards must use one Pointer Events gesture path so iOS cannot advance twice');
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const asset = assets.get(pathname);
    if (!asset) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('content-type', asset[1]); res.setHeader('cache-control', 'no-store');
    res.end(fs.readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.route('**/api/places/nearby', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const base = Math.abs(Number(body.lat) - 40.7321) < 0.00002 ? highlightPlaces : primaryPlaces;
    const category = body.category || 'all';
    const elements = category === 'coffee'
      ? base.filter(place => ['cafe', 'coffee', 'coffee_shop'].includes(String(place.category || '').toLowerCase()) || String(place.cuisine || '').toLowerCase().includes('coffee'))
      : category === 'shopping'
        ? base.filter(place => String(place.category || '').toLowerCase().includes('shop') || String(place.type || '').toLowerCase().includes('mall'))
        : category === 'things'
          ? base.filter(place => ['museum', 'attraction', 'park', 'cinema', 'theatre'].some(type => String(place.category || '').toLowerCase().includes(type) || String(place.type || '').toLowerCase().includes(type)))
          : category === 'food'
            ? base.filter(place => ['restaurant', 'bakery', 'fast_food', 'deli'].some(type => String(place.category || '').toLowerCase().includes(type) || String(place.type || '').toLowerCase().includes(type)))
            : base;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ elements }) });
  });
  await page.route('**/api/routes/compare', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const candidates = body.candidates.map(candidate => ({ id: candidate.id, taxi: body.origins.map(() => ({ minutes: 12, estimate: { low: 16, high: 23 } })), subway: body.origins.map(() => ({ minutes: 18, transfers: 1, lines: ['A'] })) }));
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

    assert.equal(await page.locator('.mode-tabs').isVisible(), false, 'route mode tabs must stay out of the nearby-place view');
    assert.equal(await page.locator('#route-status').isVisible(), false, 'route status must stay out of the nearby-place view');
    assert.equal(await page.locator('#route-results').isVisible(), false, 'per-candidate subway/taxi cards must stay out of the nearby-place view');
    assert.equal(await page.locator('#poi-filters [data-poi-filter]').count(), 5, 'nearby results need All/Food/Coffee/Shopping/Things to do filters');
    assert.equal(await page.locator('#pois .poi-card').count(), 4, 'every returned nearby place must render');
    assert.equal(await page.locator('#pois .poi-icon').count(), 4, 'every nearby place must render a category icon');
    assert.equal(await page.locator('#pois .poi-card').nth(1).locator('.poi-icon').textContent(), '🍽️', 'restaurant nearby places must use a restaurant icon');
    assert((await page.locator('#pois .poi-card').nth(1).locator('.poi-icon').getAttribute('class')).includes('poi-icon-restaurant'), 'restaurant icon must use the restaurant visual tone');
    assert((await page.locator('#poi-highlights').textContent()).includes('Coffee') && (await page.locator('#poi-highlights').textContent()).includes('Shopping'), 'category highlights must summarize available places');

    await page.locator('[data-poi-filter="coffee"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#pois .poi-card:not(.hidden)').length === 1 && document.querySelector('#poi-filter-status')?.textContent.includes('1 place'));
    assert.equal(await page.locator('#pois .poi-card:visible').count(), 1, 'Coffee filter must only show coffee places');
    assert((await page.locator('#poi-filter-status').textContent()).includes('1 place'));

    const cafe = page.locator('#pois .poi-card:visible').first();
    await cafe.press('Enter');
    await cafe.locator('.poi-detail:not(.hidden)').waitFor();
    const detail = await cafe.locator('.poi-detail').textContent();
    for (const expected of ['10 Hudson Street', '+1 212 555 0101', '4.8', '$$', '07:00', 'coffee shop']) assert(detail.includes(expected), `POI detail is missing ${expected}`);
    const mapLink = cafe.locator('a[data-map-link]');
    assert.equal(await mapLink.getAttribute('href'), 'https://www.google.com/maps/search/?api=1&query=40.7321%2C-73.9973');
    assert.equal(await mapLink.getAttribute('target'), '_blank');
    assert((await mapLink.getAttribute('rel')).includes('noopener'));
    await cafe.locator('.poi-highlight-item').first().waitFor();
    assert((await cafe.locator('.poi-highlights').textContent()).includes('Little Bakery'), 'expanded details must load nearby highlights');

    await page.locator('#decision-blind').click();
    await page.waitForSelector('#food.active');
    assert.equal((await page.locator('#food-progress').textContent()).trim(), '1 / 4');
    assert.equal(await page.locator('#food-card .food-choice-card').count(), 3, 'blind box must show a three-card stack');
    let topCard = page.locator('#food-card .food-choice-card').last();
    assert.equal(await topCard.evaluate(card => getComputedStyle(card).touchAction), 'pan-y', 'horizontal swipe cards must preserve vertical page scrolling on touch');
    const flipButton = topCard.locator('[data-flip-card]');
    assert.equal(await flipButton.count(), 1, 'current place card must expose a visible flip control');
    assert.equal(await flipButton.isVisible(), true, 'flip control must be visible on the card front');
    await flipButton.click();
    assert(await topCard.locator('.food-card-inner').evaluate(inner => inner.classList.contains('flipped')), 'Flip control must flip the current place card');
    await topCard.press('Enter');
    assert.equal(await topCard.locator('.food-card-inner').evaluate(inner => inner.classList.contains('flipped')), false, 'Enter must flip the current place card back');
    await topCard.press('Enter');
    assert(await topCard.locator('.food-card-inner').evaluate(inner => inner.classList.contains('flipped')), 'Enter must flip the current place card');
    assert((await topCard.locator('.food-card-back').textContent()).includes('10 Hudson Street'));

    await page.locator('#food-like').click();
    await page.waitForFunction(() => document.querySelector('#food-progress')?.textContent.trim() === '2 / 4');
    assert((await page.locator('#food-saved').textContent()).includes('Hudson Coffee'), 'Save button must add the current place');
    const savedPlace = page.locator('#food-saved [data-saved-index="0"]');
    await savedPlace.click();
    const savedDialog = page.locator('#food-detail-dialog[open]');
    await savedDialog.waitFor();
    const savedDetail = await savedDialog.textContent();
    for (const expected of ['Hudson Coffee', '10 Hudson Street', '+1 212 555 0101', '4.8', '$$']) assert(savedDetail.includes(expected), `saved place detail is missing ${expected}`);
    assert.equal(await savedDialog.locator('[data-map-link]').getAttribute('href'), 'https://www.google.com/maps/search/?api=1&query=40.7321%2C-73.9973');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'food-detail-close', 'saved-place dialog must move focus to its close button');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !document.querySelector('#food-detail-dialog')?.open);
    assert.equal(await savedPlace.evaluate(button => document.activeElement === button), true, 'closing saved-place details must restore focus');

    topCard = page.locator('#food-card .food-choice-card').last();
    const box = await topCard.boundingBox(); assert(box);
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
    await page.mouse.down(); await page.mouse.move(box.x + 10, box.y + box.height * 0.5, { steps: 5 }); await page.mouse.up();
    await page.waitForFunction(() => document.querySelector('#food-progress')?.textContent.trim() === '3 / 4');
    assert(!(await page.locator('#food-saved').textContent()).includes('Canal Deli'), 'left swipe must pass the current place');

    topCard = page.locator('#food-card .food-choice-card').last();
    await topCard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('#food-progress')?.textContent.trim() === '4 / 4');
    assert((await page.locator('#food-saved').textContent()).includes('Westfield'), 'ArrowRight must save the current place');
    await page.locator('#food-skip').click();
    await page.locator('#food-summary:not(.hidden)').waitFor();
    const summary = await page.locator('#food-summary').textContent();
    assert(summary.includes('Hudson Coffee') && summary.includes('Westfield') && !summary.includes('Canal Deli'));

    await page.locator('#food-restart').click();
    assert.equal((await page.locator('#food-progress').textContent()).trim(), '1 / 4');
    assert((await page.locator('#food-saved').textContent()).includes('No saved places yet'));

    topCard = page.locator('#food-card .food-choice-card').last();
    await topCard.evaluate(card => {
      const rect = card.getBoundingClientRect();
      const y = rect.top + rect.height * 0.55;
      const startX = rect.left + rect.width * 0.25;
      const endX = rect.left + rect.width * 0.8;
      const pointer = (type, clientX, buttons) => card.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX, clientY: y, buttons, bubbles: true, cancelable: true }));
      pointer('pointerdown', startX, 1);
      pointer('pointermove', endX, 1);
      pointer('pointerup', endX, 0);
    });
    await page.waitForFunction(() => document.querySelector('#food-progress')?.textContent.trim() === '2 / 4');
    assert((await page.locator('#food-saved').textContent()).includes('Hudson Coffee'), 'touch swipe right must save the current place');
    await page.locator('#food-reset').click();
    assert.equal((await page.locator('#food-progress').textContent()).trim(), '1 / 4');

    topCard = page.locator('#food-card .food-choice-card').last();
    await topCard.locator('[data-flip-card]').click();
    assert(await topCard.locator('.food-card-inner').evaluate(inner => inner.classList.contains('flipped')), 'card must be flipped before testing back-face swipe');
    await topCard.evaluate(card => {
      const rect = card.getBoundingClientRect();
      const y = rect.top + rect.height * 0.55;
      const startX = rect.left + rect.width * 0.75;
      const endX = rect.left + rect.width * 0.2;
      const pointer = (type, clientX, buttons) => card.dispatchEvent(new PointerEvent(type, { pointerId: 8, pointerType: 'touch', isPrimary: true, clientX, clientY: y, buttons, bubbles: true, cancelable: true }));
      pointer('pointerdown', startX, 1);
      pointer('pointermove', endX, 1);
      pointer('pointerup', endX, 0);
    });
    await page.waitForFunction(() => document.querySelector('#food-progress')?.textContent.trim() === '2 / 4');
    assert(!(await page.locator('#food-saved').textContent()).includes('Hudson Coffee'), 'a back-face left swipe must pass the current place');
    await page.locator('#food-reset').click();
    assert.equal((await page.locator('#food-progress').textContent()).trim(), '1 / 4');

    for (const width of [320, 360, 390, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false, `POI and blind-box UI must not overflow horizontally at ${width}px`);
    }
    assert.equal(pageErrors.length, 0, `page errors: ${pageErrors.join(' | ')}`);
    console.log('POI UI checks passed.');
  } finally {
    await context.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
