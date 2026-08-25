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

const matrix = engine.buildRouteMatrix([
  {id: 'a', stationId: astoria.stationId},
  {id: 'b', stationId: bedford.stationId}
], {departAt: '2026-08-28T19:00:00'});
assert(matrix.candidates.length >= 440);
assert(matrix.routeMatrix.some(route => route.memberId === 'a' && route.candidateId === union.stationId));
assert(matrix.routeMatrix.some(route => route.memberId === 'b' && route.candidateId === union.stationId));

const accessible = engine.buildRouteMatrix([{id: 'a', stationId: union.stationId}], {requireAccessible: true});
assert(accessible.candidates.every(station => station.accessibility === 'full'));

console.log('NYC transit graph checks passed.');
