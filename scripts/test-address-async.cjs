'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('C:/Users/BitAltas/AppData/Local/OpenAI/Codex/runtimes/cua_node/b474a88d5d105afa/bin/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const adapterSource = fs.readFileSync(path.join(root, 'nyc-map-adapter.js'), 'utf8');
assert(!/activeAutocomplete/.test(adapterSource), 'map adapter must not own a global autocomplete abort controller');
assert(/autocomplete\s*:\s*autocomplete/.test(adapterSource) && /options/.test(adapterSource), 'autocomplete must expose caller-owned cancellation');
const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const file = pathname === '/' ? 'index.html' : pathname.slice(1);
  const allowed = new Set(['index.html', 'nyc-core.js', 'nyc-map-adapter.js', 'nyc-room-adapter.js', 'nyc-route-adapter.js']);
  if (!allowed.has(file)) { res.statusCode = 404; return res.end('Not found'); }
  res.setHeader('content-type', file.endsWith('.js') ? 'text/javascript' : 'text/html');
  res.end(fs.readFileSync(path.join(root, file)));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage();
  const pageErrors = [];
  page.on('pageerror', error => { pageErrors.push(error); console.error('pageerror', error.message); });
  page.on('console', message => { if (message.type() === 'error') console.error('console', message.text()); });
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded', timeout: 2000 });
    await page.evaluate(() => document.querySelector('[data-open="midpoint"]').click());
    await page.waitForSelector('#places .place-block input', { timeout: 2000 });
  } catch (error) { throw error; }
  const inputs = () => page.locator('#places .place-block input');
  const makeRow = async () => { await page.locator('#add-place').click(); return inputs().nth(1); };
  try {
    const a = inputs().nth(0); const b = await makeRow();
    await page.evaluate(() => {
      const pending = {};
      window.MidlaneNYCMap.autocomplete = text => new Promise(resolve => { (pending[text] ||= []).push(resolve); });
      window.__resolveAuto = (text, hit) => { if (!pending[text] || !pending[text].length) throw Error(`autocomplete ${text} was not pending`); pending[text].splice(0, 1)[0]([hit]); };
      window.__autoPending = pending;
    });
    await page.evaluate(() => { const [first, second] = document.querySelectorAll('#places .place-block input'); first.value = 'Alpha'; first.dispatchEvent(new Event('input', { bubbles: true })); second.value = 'Bravo'; second.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.waitForTimeout(300);
    await page.waitForFunction(() => window.__autoPending.Alpha?.length && window.__autoPending.Bravo?.length, null, { timeout: 2000 });
    await page.evaluate(() => { window.__resolveAuto('Bravo', { label: 'Bravo result', detail: 'B', lat: 40.7, lng: -74 }); });
    await page.evaluate(() => { window.__resolveAuto('Alpha', { label: 'Alpha result', detail: 'A', lat: 40.8, lng: -73.9 }); });
    await page.waitForFunction(() => [...document.querySelectorAll('.suggestions')].some(x => x.textContent.includes('Alpha result')) && [...document.querySelectorAll('.suggestions')].some(x => x.textContent.includes('Bravo result')), null, { timeout: 2000 });

    await a.fill('Alpha one'); await page.waitForTimeout(300); await a.fill('Alpha two'); await page.waitForTimeout(300);
    await page.evaluate(() => window.__resolveAuto('Alpha two', { label: 'Alpha two result', lat: 40.71, lng: -74 }));
    await page.evaluate(() => window.__resolveAuto('Alpha one', { label: 'STALE alpha one', lat: 40.72, lng: -74 }));
    await page.waitForFunction(() => document.querySelectorAll('.suggestions')[0].textContent.includes('Alpha two result'), null, { timeout: 2000 });
    assert(!await page.locator('.suggestions').nth(0).textContent().then(t => t.includes('STALE alpha one')));

    await b.fill('Remove me'); await page.waitForTimeout(300); await page.waitForFunction(() => window.__autoPending['Remove me']?.length, null, { timeout: 2000 });
    const removedRow = b.locator('xpath=..').locator('xpath=..'); await removedRow.locator('.remove').click();
    await page.evaluate(() => window.__resolveAuto('Remove me', { label: 'STALE removed', lat: 9, lng: 9 }));
    await page.waitForTimeout(50); assert.equal(await page.locator('#places .place-block').count(), 1, 'removed row must stay detached after late autocomplete');

    const second = await makeRow();
    await page.evaluate(() => { window.MidlaneNYCMap.autocomplete = () => Promise.resolve([]); window.__calculatePending = new Promise(resolve => { window.__resolveCalculate = resolve; }); window.__calculateGeocodeCalls = 0; window.MidlaneNYCMap.geocode = () => { window.__calculateGeocodeCalls++; return window.__calculatePending; }; });
    await page.evaluate(() => { const [first, other] = document.querySelectorAll('#places .place-block input'); first.value = 'Calculate old'; other.value = 'Calculate other'; first.dispatchEvent(new Event('input', { bubbles: true })); other.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.evaluate(() => { const input = document.querySelector('#places .place-block input'); delete input.dataset.lat; delete input.dataset.lng; });
    await page.evaluate(() => document.querySelector('#calculate').click());
    await page.waitForFunction(() => window.__calculateGeocodeCalls === 1, null, { timeout: 2000 });
    const dialogPromise = page.waitForEvent('dialog', { timeout: 2000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([dialogPromise, page.evaluate(() => { const input = document.querySelector('#places .place-block input'); input.value = 'Calculate new'; input.dispatchEvent(new Event('input', { bubbles: true })); window.__resolveCalculate({ label: 'Calculate old', lat: 1, lng: 2 }); })]);
    await page.waitForTimeout(100); assert(await page.locator('#mid-result').evaluate(el => el.classList.contains('hidden')), 'stale calculate must not render midpoint');
    assert.equal(pageErrors.length, 0, 'calculate guard must not produce an unhandled page error');

    await page.evaluate(() => { window.MidlaneNYCMap.geocode = () => window.__geocodePromise; window.__geocodePromise = new Promise(resolve => { window.__resolveGeocode = resolve; }); });
    await a.fill('Old address'); await a.dispatchEvent('change'); await a.fill('New address');
    await page.evaluate(() => window.__resolveGeocode({ label: 'Old address', lat: 1, lng: 2 }));
    await page.waitForTimeout(50); assert.equal(await a.getAttribute('data-lat'), null, 'late geocode must not write old coordinates');

    await page.evaluate(() => { window.MidlaneNYCMap.locate = () => window.__locatePromise; window.__locatePromise = new Promise(resolve => { window.__resolveLocate = resolve; }); window.MidlaneNYCMap.reverse = () => Promise.resolve('Located old'); });
    await a.locator('xpath=..').locator('.locate').click(); await a.fill('Typed while locating'); await page.evaluate(() => window.__resolveLocate({ lat: 3, lng: 4 }));
    await page.waitForTimeout(50); assert.equal(await a.inputValue(), 'Typed while locating', 'late locate must not replace newer text'); assert.equal(await a.getAttribute('data-lat'), null);

    await page.evaluate(() => { window.MidlaneNYCMap.locate = () => Promise.resolve({ lat: 5, lng: 6 }); window.MidlaneNYCMap.reverse = () => new Promise(resolve => { window.__resolveReverse = resolve; }); });
    await a.locator('xpath=..').locator('.locate').click(); await page.waitForTimeout(20); await a.fill('Typed while reversing'); await page.evaluate(() => window.__resolveReverse('Located stale'));
    await page.waitForTimeout(50); assert.equal(await a.inputValue(), 'Typed while reversing'); assert.equal(await a.getAttribute('data-lat'), null);

    // A WebView can leave getCurrentPosition pending forever; the row must not stay in the loading label.
    await page.evaluate(() => { window.MidlaneNYCMap.CONFIG.locationTimeoutMs = 1000; window.MidlaneNYCMap.locate = () => new Promise(() => {}); });
    await a.locator('xpath=..').locator('.locate').click();
    await page.waitForFunction(() => document.querySelector('#places .place-block input')?.value !== 'Finding your location…', null, { timeout: 2_000 });
    assert.notEqual(await a.inputValue(), 'Finding your location…', 'location watchdog must clear a permanently pending request');

    // Calculate must discard a completed point set when reverse geocoding is still pending.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      rows[0].value = 'Reverse old'; rows[0].dataset.lat = '40.70'; rows[0].dataset.lng = '-74.00';
      rows[1].value = 'Reverse other'; rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99';
      window.MidlaneNYCMap.nearby = () => Promise.resolve([]); window.MidlaneNYCRoutes.compare = () => Promise.resolve({ candidates: [] });
      window.__reverseCalls = 0; window.__reversePending = new Promise((resolve, reject) => { window.__resolveCalculateReverse = resolve; setTimeout(() => reject(Error('reverse watchdog')), 2000); });
      window.MidlaneNYCMap.reverse = () => { window.__reverseCalls++; return window.__reversePending; };
    });
    await page.evaluate(() => document.querySelector('#calculate').click());
    await page.waitForFunction(() => window.__reverseCalls === 1, null, { timeout: 2000 });
    const reverseDialog = page.waitForEvent('dialog', { timeout: 2000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([reverseDialog, page.evaluate(() => { const input = document.querySelector('#places .place-block input'); input.value = 'Reverse new'; input.dispatchEvent(new Event('input', { bubbles: true })); window.__resolveCalculateReverse('Reverse old label'); })]);
    await page.waitForTimeout(50); assert(await page.locator('#mid-result').evaluate(el => el.classList.contains('hidden'))); assert.equal(await a.inputValue(), 'Reverse new');
    assert.equal(await page.locator('#pois').textContent(), ''); assert.equal(await page.locator('#route-results').textContent(), '');

    // A row added while nearby search is pending must invalidate the calculation.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      rows[0].value = 'Nearby A'; rows[0].dataset.lat = '40.70'; rows[0].dataset.lng = '-74.00';
      rows[1].value = 'Nearby B'; rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99';
      window.MidlaneNYCMap.reverse = () => Promise.resolve('Nearby midpoint'); window.__nearbyCalls = 0;
      window.__nearbyPending = new Promise((resolve, reject) => { window.__resolveNearby = resolve; setTimeout(() => reject(Error('nearby watchdog')), 2000); });
      window.MidlaneNYCMap.nearby = () => { window.__nearbyCalls++; return window.__nearbyPending; };
      window.MidlaneNYCRoutes.compare = () => Promise.resolve({ candidates: [] });
    });
    await page.evaluate(() => document.querySelector('#calculate').click());
    await page.waitForFunction(() => window.__nearbyCalls === 1, null, { timeout: 2000 });
    const nearbyDialog = page.waitForEvent('dialog', { timeout: 2000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([nearbyDialog, page.evaluate(() => { document.querySelector('#add-place').click(); window.__resolveNearby([]); })]);
    await page.waitForTimeout(50); assert.equal(await page.locator('#places .place-block').count(), 3); assert(await page.locator('#mid-result').evaluate(el => el.classList.contains('hidden')));
    assert.equal(await page.locator('#pois').textContent(), ''); assert.equal(await page.locator('#decision-list').textContent(), ''); assert.equal(await page.locator('#route-results').textContent(), '');
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_food_v1') || '{"deck":[]}').deck), []);

    // A route comparison that resolves after an address edit must not commit any draft.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      rows[0].value = 'Routes A'; rows[0].dataset.lat = '40.70'; rows[0].dataset.lng = '-74.00';
      rows[1].value = 'Routes B'; rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99';
      rows.forEach(input => input.dispatchEvent(new Event('input', { bubbles: true })));
      window.MidlaneNYCMap.reverse = () => Promise.resolve('Routes midpoint');
      window.MidlaneNYCMap.nearby = () => Promise.resolve([{ id: 'marker', name: 'Marker place', type: 'cafe', lat: 40.705, lng: -73.995, distance: 0.2 }]);
      window.__routeCalls = 0;
      window.__routePending = new Promise((resolve, reject) => { window.__resolveRoute = resolve; setTimeout(() => reject(Error('route watchdog')), 2000); });
      window.MidlaneNYCRoutes.compare = () => { window.__routeCalls++; return window.__routePending; };
    });
    await page.evaluate(() => document.querySelector('#calculate').click());
    await page.waitForFunction(() => window.__routeCalls === 1, null, { timeout: 2000 });
    const routeDialog = page.waitForEvent('dialog', { timeout: 2000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([routeDialog, page.evaluate(() => {
      const input = document.querySelector('#places .place-block input');
      input.value = 'Routes changed'; input.dispatchEvent(new Event('input', { bubbles: true }));
      window.__resolveRoute({ candidates: [{ id: 'center', fairness: { subway: {}, taxi: {} } }] });
    })]);
    await page.waitForTimeout(50);
    const routeState = await page.evaluate(() => ({
      points: window.__testApp.points, food: window.__testApp.food, decision: window.__testApp.decisionCandidates, routes: window.__testApp.routeCandidates,
      foodStorage: JSON.parse(localStorage.getItem('midlane_nyc_food_v1') || '{"deck":[]}'),
      resultHidden: document.querySelector('#mid-result').classList.contains('hidden'),
      label: document.querySelector('#mid-label').textContent,
      pois: document.querySelector('#pois').textContent,
      decisionDom: document.querySelector('#decision-list').textContent,
      routesDom: document.querySelector('#route-results').textContent,
      map: document.querySelector('#map').textContent,
      hasMarker: document.querySelector('#map').textContent.includes('Marker place')
    }));
    assert.deepEqual(routeState.points, []); assert.deepEqual(routeState.food.deck, []);
    assert.deepEqual(routeState.decision, []); assert.deepEqual(routeState.routes, []);
    assert.deepEqual(routeState.foodStorage.deck, []); assert(routeState.resultHidden);
    assert.equal(routeState.label, ''); assert.equal(routeState.pois, ''); assert.equal(routeState.decisionDom, '');
    assert.equal(routeState.routesDom, ''); assert.equal(routeState.map, ''); assert.equal(routeState.hasMarker, false);

    // A publish response that arrives after removing a calculated row is stale too.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      rows[0].value = 'Publish A'; rows[1].value = 'Publish B'; rows[2].value = 'Publish C';
      rows.forEach(input => input.dispatchEvent(new Event('input', { bubbles: true })));
      rows[0].dataset.lat = '40.70'; rows[0].dataset.lng = '-74.00';
      rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99';
      rows[2].dataset.lat = '40.72'; rows[2].dataset.lng = '-73.98';
      const oldRoom = { code: 'PUB1', revision: 3, members: [{ uid: 'u1', name: 'Me', role: 'owner' }], meetup: { people: [], decision: { roundId: 'r1', revision: 3, state: 'open', candidates: [{ id: 'old', name: 'Old place', lat: 40.7, lng: -74 }], votes: [] } } };
      window.__testApp.rooms.midpoint = { type: 'midpoint', docId: 'pub-doc', room: oldRoom, viewer: { uid: 'u1', membershipEpoch: 1, isOwner: true }, code: 'PUB1' };
      window.__publishRoom = oldRoom; window.__publishCalls = 0; window.__syncPayload = null; window.__syncPayloads = [];
      window.MidlaneNYCMap.reverse = () => Promise.resolve('Publish midpoint');
      window.MidlaneNYCMap.nearby = () => Promise.resolve([{ id: 'marker', name: 'Publish marker', type: 'cafe', lat: 40.705, lng: -73.995, distance: 0.2 }]);
      window.MidlaneNYCRoutes.compare = () => Promise.resolve({ candidates: [] });
      window.__publishPending = new Promise((resolve, reject) => { window.__resolvePublish = resolve; setTimeout(() => reject(Error('publish watchdog')), 2000); });
      window.MidlaneNYCRoom.call = (action, payload) => {
        if (action === 'syncMeetupPoints') { window.__syncPayload = payload; window.__syncPayloads.push(payload); return Promise.resolve({ applied: true, room: window.__publishRoom, viewer: window.__testApp.rooms.midpoint.viewer }); }
        if (action === 'publishDecisionCandidates') { window.__publishCalls++; return window.__publishPending; }
        throw Error(`unexpected action ${action}`);
      };
    });
    await page.evaluate(() => document.querySelector('#calculate').click());
    await page.waitForFunction(() => window.__publishCalls === 1, null, { timeout: 2000 });
    const publishDialog = page.waitForEvent('dialog', { timeout: 2000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([publishDialog, page.evaluate(() => {
      const row = document.querySelectorAll('#places .place-block')[2]; row.querySelector('.remove').click();
      window.__resolvePublish({ room: { ...window.__publishRoom, meetup: { ...window.__publishRoom.meetup, decision: { ...window.__publishRoom.meetup.decision, candidates: [{ id: 'poi_server', name: 'Publish marker', lat: 40.705, lng: -73.995 }] } } }, viewer: window.__testApp.rooms.midpoint.viewer, code: 'PUB1' });
    })]);
    await page.waitForTimeout(80);
    const publishState = await page.evaluate(() => ({
      points: window.__testApp.points, food: window.__testApp.food, decision: window.__testApp.decisionCandidates, routes: window.__testApp.routeCandidates,
      sessionRoom: window.__testApp.rooms.midpoint.room,
      syncPoints: (window.__syncPayloads.find(payload => payload.points.length === 3) || window.__syncPayload || { points: [] }).points,
      foodStorage: JSON.parse(localStorage.getItem('midlane_nyc_food_v1') || '{"deck":[]}'),
      resultHidden: document.querySelector('#mid-result').classList.contains('hidden'),
      decisionDom: document.querySelector('#decision-list').textContent,
      routesDom: document.querySelector('#route-results').textContent,
      map: document.querySelector('#map').textContent
    }));
    assert.equal(publishState.syncPoints.length, 3); assert.equal(publishState.syncPoints[0].lat, 40.70);
    assert.deepEqual(publishState.points, []); assert.deepEqual(publishState.food.deck, []);
    assert.deepEqual(publishState.decision, []); assert.deepEqual(publishState.routes, []);
    assert.equal(publishState.sessionRoom.meetup.decision.candidates[0].id, 'old');
    assert.deepEqual(publishState.foodStorage.deck, []); assert(publishState.resultHidden);
    assert(!publishState.decisionDom.includes('Publish marker')); assert(!publishState.decisionDom.includes('poi_server'));
    assert.equal(publishState.routesDom, ''); assert.equal(publishState.map, '');

    // A current shared calculation must commit the synchronized points and the
    // server-owned candidate IDs everywhere in one successful pass.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      if (rows[2]) rows[2].closest('.place-block').remove();
      rows[0].value = 'Success A'; delete rows[0].dataset.lat; delete rows[0].dataset.lng; rows[0].closest('.place-block').dataset.uid = 'u1';
      rows[1].value = 'Success Guest'; rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99'; rows[1].closest('.place-block').dataset.uid = 'u2'; rows[1].closest('.place-block').dataset.pointId = 'guest-point'; rows[1].disabled = true;
      const viewer = { uid: 'u1', membershipEpoch: 1, isOwner: true };
      const baseRoom = { code: 'GOOD1', revision: 8, members: [{ uid: 'u1', name: 'Me', role: 'owner' }], meetup: { people: [], decision: { roundId: 'success-round', revision: 1, state: 'open', candidates: [], votes: [] } } };
      window.__testApp.rooms.midpoint = { type: 'midpoint', docId: 'success-doc', room: baseRoom, viewer, code: 'GOOD1' };
      window.__testApp.meetupMutationAt = 0;
      window.__successSyncPayload = null;
      window.MidlaneNYCMap.geocode = () => Promise.resolve({ label: 'Success A', address: 'Success A', lat: 40.70, lng: -74.00 });
      window.MidlaneNYCMap.reverse = () => Promise.resolve('Success midpoint');
      window.MidlaneNYCMap.nearby = () => Promise.resolve([{ id: 'client-marker', name: 'Success marker', type: 'cafe', category: 'cafe', lat: 40.705, lng: -73.995, distance: 0.2 }]);
      window.MidlaneNYCRoutes.compare = (routePoints, candidates) => { window.__successRoutePoints = routePoints; return Promise.resolve({ candidates: candidates.map(candidate => ({ id: candidate.id, fairness: { subway: { average: 12 }, taxi: { average: 8 } }, subway: [], taxi: [] })) }); };
      window.MidlaneNYCRoom.call = (action, payload) => {
        if (action === 'syncMeetupPoints') {
          window.__successSyncPayload = payload;
          return Promise.resolve({ applied: true, currentPointVersion: 777, room: { ...baseRoom, revision: 9, meetup: { ...baseRoom.meetup, people: payload.points.concat([{ address: 'Success Guest', lat: 40.71, lng: -73.99, uid: 'u2', pointId: 'guest-point' }]).map((point, index) => ({ ...point, uid: point.uid || 'u1', pointId: point.pointId || `point-${index}`, updatedAt: 777 })) } }, viewer, code: 'GOOD1' });
        }
        if (action === 'publishDecisionCandidates') {
          const serverCandidates = payload.candidates.map(candidate => ({ ...candidate, id: 'server-marker' }));
          return Promise.resolve({ room: { ...baseRoom, revision: 10, meetup: { ...baseRoom.meetup, people: (window.__successSyncPayload || { points: [] }).points.concat([{ address: 'Success Guest', lat: 40.71, lng: -73.99, uid: 'u2', pointId: 'guest-point' }]), decision: { ...baseRoom.meetup.decision, revision: 2, candidates: serverCandidates } } }, viewer, code: 'GOOD1' });
        }
        throw Error(`unexpected action ${action}`);
      };
    });
    await page.locator('#calculate').click();
    await page.waitForFunction(() => !document.querySelector('#mid-result').classList.contains('hidden') && !document.querySelector('#calculate').disabled, null, { timeout: 2000 });
    const successState = await page.evaluate(() => ({
      syncPayload: window.__successSyncPayload,
      mutationAt: window.__testApp.meetupMutationAt,
      points: window.__testApp.points,
      food: window.__testApp.food,
      decision: window.__testApp.decisionCandidates,
      routes: window.__testApp.routeCandidates,
      roomCandidates: window.__testApp.rooms.midpoint.room.meetup.decision.candidates,
      storedFood: JSON.parse(localStorage.getItem('midlane_nyc_food_v1')),
      label: document.querySelector('#mid-label').textContent,
      decisionDom: document.querySelector('#decision-list').textContent,
      mapPopulated: document.querySelector('#map').childElementCount > 0
    }));
    assert.deepEqual(successState.syncPayload.points.map(point => ({ address: point.address, lat: point.lat, lng: point.lng })), [{ address: 'Success A', lat: 40.70, lng: -74.00 }]);
    assert.equal(await page.evaluate(() => window.__successRoutePoints.length), 2, 'routes must include locked guest point');
    assert.equal(await page.locator('#places .place-block').nth(1).getAttribute('data-point-id'), 'guest-point');
    assert.equal(successState.mutationAt, 777); assert.equal(successState.points.length, 2);
    assert.equal(successState.food.deck[0].id, 'server-marker'); assert.equal(successState.decision[0].id, 'server-marker');
    assert.equal(successState.roomCandidates[0].id, 'server-marker'); assert.equal(successState.storedFood.deck[0].id, 'server-marker');
    assert(successState.routes.length > 0); assert.equal(successState.label, 'Success midpoint');
    assert(successState.decisionDom.includes('Success marker')); assert(successState.mapPopulated, 'successful calculation must render a map or its explicit fallback');

    // A shared response with a missing meetup point must refresh authority and
    // leave all derived calculation state untouched.
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll('#places .place-block input')];
      rows[0].disabled = false; rows[0].value = 'Mismatch A'; rows[0].dataset.lat = '40.70'; rows[0].dataset.lng = '-74.00';
      rows[1].disabled = true; rows[1].value = 'Mismatch Guest'; rows[1].dataset.lat = '40.71'; rows[1].dataset.lng = '-73.99';
      const session = window.__testApp.rooms.midpoint, authoritative = { ...session.room, revision: 99, meetup: { ...session.room.meetup, people: [{ uid: 'u1', pointId: 'owner-point', address: 'Mismatch A', lat: 40.70, lng: -74.00 }, { uid: 'u2', pointId: 'guest-point', address: 'Mismatch Guest', lat: 40.71, lng: -73.99 }] } };
      window.__mismatchRefresh = 0; window.__testApp.points = []; window.__testApp.food = { deck: [], saved: [], index: 0 }; window.__testApp.decisionCandidates = []; window.__testApp.routeCandidates = [];
      window.MidlaneNYCRoom.get = () => { window.__mismatchRefresh++; return Promise.resolve({ room: authoritative, viewer: session.viewer, code: session.code }); };
      window.MidlaneNYCRoom.call = (action, payload) => action === 'syncMeetupPoints' ? Promise.resolve({ applied: true, room: { ...authoritative, meetup: { ...authoritative.meetup, people: [authoritative.meetup.people[0]] } }, viewer: session.viewer, code: session.code }) : Promise.resolve({ room: authoritative, viewer: session.viewer, code: session.code });
      window.MidlaneNYCMap.reverse = () => Promise.resolve('Mismatch midpoint'); window.MidlaneNYCMap.nearby = () => Promise.resolve([]); window.MidlaneNYCRoutes.compare = () => Promise.resolve({ candidates: [] });
    });
    const mismatchDialog = page.waitForEvent('dialog', { timeout: 5000 }).then(async dialog => { assert.match(dialog.message(), /changed while calculating|calculate again/i); await dialog.accept(); });
    await Promise.all([mismatchDialog, page.locator('#calculate').click()]);
    await page.waitForFunction(() => window.__mismatchRefresh === 1, null, { timeout: 5000 });
    const mismatchState = await page.evaluate(() => ({ points: window.__testApp.points, food: window.__testApp.food, decision: window.__testApp.decisionCandidates, routes: window.__testApp.routeCandidates, revision: window.__testApp.rooms.midpoint.room.revision }));
    assert.deepEqual(mismatchState.points, []); assert.deepEqual(mismatchState.food.deck, []); assert.deepEqual(mismatchState.decision, []); assert.deepEqual(mismatchState.routes, []); assert.equal(mismatchState.revision, 99);
    console.log('address async isolation tests passed');
  } finally {
    await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 2000))]);
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
})().catch(async error => {
  console.error(error.stack || error);
  if (server.listening) await new Promise(resolve => server.close(resolve));
  process.exitCode = 1;
});
