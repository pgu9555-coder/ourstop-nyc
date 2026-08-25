/* Run: node scripts/test-nyc.cjs */
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { ASSET_MANIFEST } = require('./site-assets.cjs');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const html = read('index.html');
const app = read('pintu-app.js');
const tools = read('pintu-tools.js');
const core = require(path.join(root, 'nyc-core.js'));
const fairness = require(path.join(root, 'nyc-fairness.js'));
const transit = require(path.join(root, 'nyc-transit.js'));

assert.strictEqual(new Set(ASSET_MANIFEST.map((asset) => asset.route)).size, ASSET_MANIFEST.length, 'duplicate hosted asset route');
assert.strictEqual(new Set(ASSET_MANIFEST.map((asset) => asset.source)).size, ASSET_MANIFEST.length - 1, 'unexpected duplicate source policy change');
for (const asset of ASSET_MANIFEST) {
  assert(fs.existsSync(path.join(root, asset.source)), 'manifest source missing: ' + asset.source);
}
const localScriptSources = Array.from(html.matchAll(/<script\s+[^>]*src="([^"]+)"/g), (match) => match[1])
  .filter((source) => !/^https?:\/\//.test(source));
const hostedScriptSources = ASSET_MANIFEST.filter((asset) => asset.type.startsWith('text/javascript')).map((asset) => asset.source);
assert.deepStrictEqual(localScriptSources, hostedScriptSources, 'HTML local scripts must exactly match the hosted asset manifest');

assert(!/AMap|CloudBase|cloudbase\.net|securityJsCode|uri\.amap|pintu-d4g/i.test(html + read('nyc-map-adapter.js')), 'Chinese map/backend code remains');
assert(/Pintu NYC/.test(html) && /PintuNYCTransit/.test(read('nyc-transit.js')) && /PintuNYCFairness/.test(read('nyc-fairness.js')), 'Pintu transit globals missing');
assert(/PintuNYCMap/.test(read('nyc-map-adapter.js')) && /MidlaneNYCMap/.test(read('nyc-map-adapter.js')), 'map compatibility globals missing');
assert(/pintu_nyc_(trips|spinner)_v1/.test(tools), 'Pintu local storage keys missing');
assert(/midlane_nyc_(trips|spinner)_v1/.test(tools), 'legacy local storage migration missing');
assert(/pintu-tools\.js/.test(html) && /PintuNYCTools\.init/.test(app), 'tools module must load before the planner app');
for (const needle of ['Find somewhere fair.', 'Compare NYC subway time', 'MTA schedule estimate', 'manifest.webmanifest', 'assets/pintu-mark.svg', 'id="find-fair"', 'data-mode="fairest"', 'data-mode="fastest"', 'data-mode="fewestTransfers"', 'Prefer fully accessible destinations', 'Use NYC sample', 'Share shortlist', 'Transit directions', 'Decision spinner', 'Group ledger', 'id="spin"', 'id="save-expense"', 'id="cancel-expense"']) {
  assert(html.includes(needle), 'missing UI element: ' + needle);
}
for (const needle of ['PintuNYCMap.geocode', "result.valid && Number.isFinite", 'data-result-index', 'navigator.share', 'data-edit-expense', 'data-delete-expense', 'requiresAccessibility', 'result.routes', 'PintuNYCMap.directionsUrl(candidate, origin)', 'nearbyRequestVersion', 'readableText']) {
  assert((app + tools).includes(needle), 'missing application behavior: ' + needle);
}
assert(fs.existsSync(path.join(root, 'docs', 'product-spec.md')) && fs.existsSync(path.join(root, 'docs', 'architecture.md')), 'portfolio documentation missing');
new vm.Script(read('nyc-core.js'));
new vm.Script(read('nyc-map-adapter.js'));
new vm.Script(read('nyc-fairness.js'));
new vm.Script(read('nyc-transit.js'));
new vm.Script(app);
new vm.Script(tools);

const shares = core.splitCents(1001, ['A', 'B', 'C']);
assert.deepStrictEqual(shares.map((x) => x.cents), [334, 334, 333]);
assert.strictEqual(shares.reduce((s, x) => s + x.cents, 0), 1001);
const lines = core.settlement(['A', 'B', 'C'], [{ payer: 'A', cents: 1001, splitMembers: ['A', 'B', 'C'] }]);
assert.strictEqual(lines.reduce((s, x) => s + x.cents, 0), 667);
assert.deepStrictEqual(lines.map((x) => x.cents), [334, 333]);
assert.strictEqual(core.targetRotation(0, 2, 0, 5) % 360, 270);
assert.strictEqual(core.targetRotation(1, 2, 0, 5) % 360, 90);
assert.strictEqual(core.targetRotation(2, 3, 725, 5) % 360, 60);

const graph = JSON.parse(read('data/nyc-subway-graph.json'));
assert(graph.stations.length >= 445, 'expected at least 445 station complexes');
assert(graph.edges.length >= 1800, 'expected scheduled edges for subway routes');
const engine = transit.createEngine(graph);
const union = engine.searchStations('Union Sq', 2)[0];
assert(union && engine.station(union.stationId).name === '14 St-Union Sq', 'Union Square graph station missing');
const astoria = engine.searchStations('Astoria-Ditmars', 2)[0];
const bedford = engine.searchStations('Bedford Av', 4).find((item) => item.detail.includes('L'));
assert(astoria && bedford, 'well-known graph stations missing');
const routes = engine.routesFrom({ stationId: astoria.stationId }, { departAt: '2026-08-28T19:00:00' });
assert(routes[union.stationId] && routes[union.stationId].durationMinutes >= 20, 'Astoria route to Union Square missing');
const matrix = engine.buildRouteMatrix([{ id: 'a', stationId: astoria.stationId }, { id: 'b', stationId: bedford.stationId }], { departAt: '2026-08-28T19:00:00' });
assert(matrix.candidates.length >= 445 && matrix.routeMatrix.some((r) => r.candidateId === union.stationId), 'transit matrix incomplete');
assert(engine.buildRouteMatrix([{ id: 'a', stationId: union.stationId }], { requireAccessible: true }).candidates.every((s) => s.accessibility === 'full'), 'accessibility filter failed');

const sampleCandidates = [{ id: 'fair', name: 'Fair' }, { id: 'fast', name: 'Fast' }, { id: 'transfer', name: 'Easy' }];
const sampleRoutes = [
  ['a', 'fair', 30, 1], ['b', 'fair', 30, 1], ['a', 'fast', 5, 2], ['b', 'fast', 40, 2], ['a', 'transfer', 32, 0], ['b', 'transfer', 32, 0],
].map(([memberId, candidateId, durationMinutes, transfers]) => ({ memberId, candidateId, durationMinutes, transfers, walkMinutes: 8 }));
assert.strictEqual(fairness.rankCandidates({ members: [{ id: 'a' }, { id: 'b' }], candidates: sampleCandidates, routeMatrix: sampleRoutes })[0].id, 'fair');
assert.strictEqual(fairness.rankCandidates({ members: [{ id: 'a' }, { id: 'b' }], candidates: sampleCandidates, routeMatrix: sampleRoutes }, { sort: 'fastest' })[0].id, 'fast');
assert.strictEqual(fairness.rankCandidates({ members: [{ id: 'a' }, { id: 'b' }], candidates: sampleCandidates, routeMatrix: sampleRoutes }, { sort: 'fewestTransfers' })[0].id, 'transfer');

require(path.join(root, 'scripts', 'build-site.cjs'));
const worker = read('dist/server/index.js');
const hosting = JSON.parse(read('dist/.openai/hosting.json'));
assert.strictEqual(hosting.project_id, 'appgprj_6a7dd63c9ef081919ec8309c5a8da971');
for (const asset of ASSET_MANIFEST) {
  assert(worker.includes(JSON.stringify(asset.route)), 'missing worker route: ' + asset.route);
  assert(worker.includes(JSON.stringify(asset.type)), 'missing worker MIME type: ' + asset.route);
}
for (const needle of ['Method not allowed', 'geolocation=(self)', 'content-security-policy', 'export default']) assert(worker.includes(needle), 'missing worker output: ' + needle);

new vm.Script(worker.replace('export default', 'globalThis.__pintuWorker ='));
(async () => {
  const workerContext = { Response, Request, URL };
  vm.createContext(workerContext);
  vm.runInContext(worker.replace('export default', 'globalThis.__pintuWorker ='), workerContext);
  const fetchWorker = (pathname, init) => workerContext.__pintuWorker.fetch(new Request(`https://pintu.test${pathname}`, init));
  const home = await fetchWorker('/');
  assert.strictEqual(home.status, 200);
  assert((await home.text()).includes('Pintu NYC'));
  assert(home.headers.get('content-security-policy').includes('geosearch.planninglabs.nyc'));
  const jsonResponse = await fetchWorker('/data/nyc-subway-graph.json');
  assert.strictEqual(jsonResponse.headers.get('content-type'), 'application/json; charset=utf-8');
  assert((await jsonResponse.text()).includes('MTA New York City Transit'));
  const manifestResponse = await fetchWorker('/manifest.webmanifest');
  assert.strictEqual(manifestResponse.headers.get('content-type'), 'application/manifest+json; charset=utf-8');
  assert.strictEqual(JSON.parse(await manifestResponse.text()).name, 'Pintu NYC');
  for (const asset of ASSET_MANIFEST) {
    const response = await fetchWorker(asset.route);
    assert.strictEqual(response.status, 200, asset.route);
    assert.strictEqual(response.headers.get('content-type'), asset.type, asset.route);
  }
  const head = await fetchWorker('/', { method: 'HEAD' });
  assert.strictEqual(head.status, 200); assert.strictEqual(await head.text(), '');
  assert.strictEqual((await fetchWorker('/missing')).status, 404);
  assert.strictEqual((await fetchWorker('/', { method: 'POST' })).status, 405);

  const responses = { autocomplete: { features: [{ geometry: { coordinates: [-74.01, 40.71] }, properties: { label: '120 Broadway, Manhattan', borough: 'Manhattan' } }] }, search: { features: [{ geometry: { coordinates: [-73.99, 40.75] }, properties: { label: 'Times Square, Manhattan', borough: 'Manhattan' } }] } };
  const context = { window: {}, navigator: {}, AbortController, setTimeout, clearTimeout, fetch: async (url) => ({ ok: true, json: async () => url.includes('/autocomplete') ? responses.autocomplete : url.includes('overpass') ? { elements: [] } : responses.search }) };
  vm.createContext(context); vm.runInContext(read('nyc-map-adapter.js'), context);
  const map = context.window.PintuNYCMap;
  assert.strictEqual(context.window.MidlaneNYCMap, map);
  const suggestions = await map.autocomplete('120 Bro'); assert.strictEqual(suggestions[0].label, '120 Broadway, Manhattan');
  const point = await map.geocode('Times Square'); assert.strictEqual(point.lat, 40.75);
  assert.strictEqual(await map.reverse(40.75, -73.99), 'NYC point near 40.75000, -73.99000');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(map.midpoint([{ lat: 40, lng: -74 }, { lat: 42, lng: -72 }]))), { lat: 41, lng: -73 });
  assert.strictEqual(typeof map.nearby, 'function', 'nearby should remain callable');
  assert.strictEqual(typeof map.addTransitResult, 'function', 'transit map rendering helper missing');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(await map.nearby(40.75, -73.99, 'coffee'))), [], 'a successful empty nearby response must stay distinct from an outage');
  const directions = new URL(map.directionsUrl({ lat: 40.75, lng: -73.99 }, { lat: 40.71, lng: -74.01 }));
  assert.strictEqual(directions.searchParams.get('travelmode'), 'transit');
  assert.strictEqual(directions.searchParams.get('origin'), '40.71,-74.01', 'participant-specific directions must include an origin');

  const failureContext = { window: {}, navigator: {}, AbortController, setTimeout, clearTimeout, fetch: async () => { throw new Error('offline'); } };
  vm.createContext(failureContext); vm.runInContext(read('nyc-map-adapter.js'), failureContext);
  await assert.rejects(failureContext.window.PintuNYCMap.geocode('Times Square'), (error) => error.code === 'ADDRESS_SEARCH_UNAVAILABLE');
  await assert.rejects(failureContext.window.PintuNYCMap.autocomplete('Times Square'), (error) => error.code === 'ADDRESS_SEARCH_UNAVAILABLE');
  await assert.rejects(failureContext.window.PintuNYCMap.nearby(40.75, -73.99, 'dinner'), (error) => error.code === 'NEARBY_SEARCH_UNAVAILABLE');
  assert(/function nearby\(lat,lng,purpose\)/.test(read('nyc-map-adapter.js')), 'nearby purpose parameter missing');
  console.log('Pintu NYC checks passed.');
})().catch((error) => { console.error(error); process.exitCode = 1; });
