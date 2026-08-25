const assert = require('assert');
const fs = require('fs');
const path = require('path');
const transit = require('../nyc-transit.js');

const graph = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'nyc-subway-graph.json'), 'utf8'));
const engine = transit.createEngine(graph);

assert(graph.stations.length >= 440, 'expected the full current subway station-complex graph');
assert(graph.edges.length >= 1800, 'expected scheduled edges for subway routes');
assert(graph.meta.source.includes('MTA New York City Transit'));

const union = engine.searchStations('Union Sq', 2)[0];
const astoria = engine.searchStations('Astoria-Ditmars', 2)[0];
const bedford = engine.searchStations('Bedford Av', 4).find(item => item.detail.includes('L'));
assert(union && astoria && bedford, 'well-known test stations should be searchable');
assert.strictEqual(engine.station(union.stationId).name, '14 St-Union Sq');

const nearest = engine.nearestStations({lat: union.lat, lng: union.lng}, 1)[0];
assert.strictEqual(nearest.station.id, union.stationId);
assert(nearest.walkMinutes <= 1.1);

const routes = engine.routesFrom({stationId: astoria.stationId}, {departAt: '2026-08-28T19:00:00'});
assert(routes[union.stationId], 'Astoria should reach Union Square');
assert(routes[union.stationId].durationMinutes >= 20);
assert(routes[union.stationId].lines.includes('N') || routes[union.stationId].lines.includes('W'));
const sameStation = engine.routesFrom({stationId: union.stationId}, {departAt: '2026-08-28T19:00:00'})[union.stationId];
assert.strictEqual(sameStation.durationMinutes, 0); assert.strictEqual(sameStation.transfers, 0);
assert.strictEqual(Object.keys(engine.routesFrom({lat: 0, lng: 0}, {maxWalkMinutes: 5})).length, 0, 'far-away origins must respect the walk limit');

const matrix = engine.buildRouteMatrix([
  {id: 'a', stationId: astoria.stationId},
  {id: 'b', stationId: bedford.stationId}
], {departAt: '2026-08-28T19:00:00'});
assert(matrix.candidates.length >= 440);
assert(matrix.routeMatrix.some(route => route.memberId === 'a' && route.candidateId === union.stationId));
assert(matrix.routeMatrix.some(route => route.memberId === 'b' && route.candidateId === union.stationId));

const accessible = engine.buildRouteMatrix([{id: 'a', stationId: union.stationId}], {requireAccessible: true});
assert(accessible.candidates.every(station => station.accessibility === 'full'));

// Regression: retaining only the fastest label per (station, route) loses a
// slower, zero-transfer path and makes the transfer ranking incorrect.
const toyGraph = {
  routes: { A: {name: 'A'}, B: {name: 'B'}, C: {name: 'C'} },
  stations: ['O', 'P', 'Q', 'X', 'D'].map((id, index) => ({id, name: id, borough: 'Test', lat: 40 + index / 100, lng: -73, lines: [], accessibility: 'full'})),
  edges: [
    {from: 'O', to: 'P', route: 'A', minutes: 1},
    {from: 'P', to: 'Q', route: 'B', minutes: 1},
    {from: 'Q', to: 'D', route: 'C', minutes: 1},
    {from: 'O', to: 'X', route: 'A', minutes: 10},
    {from: 'X', to: 'D', route: 'A', minutes: 10}
  ]
};
const toyEngine = transit.createEngine(toyGraph);
const fastestToy = toyEngine.routesFrom({stationId: 'O'}, {departAt: '2026-08-28T19:00:00'}).D;
const transferToy = toyEngine.routesFrom({stationId: 'O'}, {routeObjective: 'fewestTransfers', departAt: '2026-08-28T19:00:00'}).D;
assert(fastestToy && transferToy, 'toy graph should reach destination');
assert.strictEqual(fastestToy.transfers, 2);
assert.strictEqual(fastestToy.durationMinutes, Math.round(fastestToy.minutes));
assert.strictEqual(transferToy.transfers, 0);
assert(transferToy.minutes > fastestToy.minutes, 'fewest-transfer route is intentionally slower');
assert(transferToy.routeOptions.some(route => route.transfers === 2), 'destination Pareto frontier retains faster route');
assert(transferToy.routeOptions.some(route => route.transfers === 0 && route.lines.join(',') === 'A'));

// Equal-cost labels arriving on different active routes are equivalent, not
// mutually disqualifying. Keep one so a reachable destination cannot vanish.
const equalGraph = {
  routes: {A: {name: 'A'}, B: {name: 'B'}},
  stations: ['O', 'D'].map((id, index) => ({id, name: id, borough: 'Test', lat: 40 + index / 100, lng: -73, lines: [], accessibility: 'full'})),
  edges: [{from: 'O', to: 'D', route: 'A', minutes: 3}, {from: 'O', to: 'D', route: 'B', minutes: 3}]
};
const equalDestination = transit.createEngine(equalGraph).routesFrom({stationId: 'O'}, {departAt: '2026-08-28T19:00:00'}).D;
assert(equalDestination && Number.isFinite(equalDestination.durationMinutes), 'equal-cost route states must keep the destination reachable');
assert.strictEqual(equalDestination.routeOptions.length, 1, 'equivalent labels should be de-duplicated');

console.log('NYC transit graph checks passed.');
