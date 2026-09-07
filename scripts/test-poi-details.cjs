/* Run: node scripts/test-poi-details.cjs */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
const nearbyRoute = require(path.join(root, 'api', 'places', 'nearby.js'));

function invoke(req) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const res = {
      statusCode: 200,
      setHeader(name, value) { headers[String(name).toLowerCase()] = value; },
      end(raw) {
        try { resolve({ status: res.statusCode, headers, body: JSON.parse(raw || '{}') }); }
        catch (error) { reject(error); }
      }
    };
    Promise.resolve(nearbyRoute(req, res)).catch(reject);
  });
}

async function main() {
  const originalFetch = global.fetch;
  let requestedUrl = '';
  global.fetch = async url => {
    requestedUrl = String(url);
    return {
      ok: true,
      text: async () => JSON.stringify([{
        place_id: 501,
        lat: '40.71280',
        lon: '-74.00600',
        type: 'restaurant',
        category: 'amenity',
        display_name: 'Harbor Table, 1 Broadway, Manhattan, New York',
        namedetails: { name: 'Harbor Table' },
        address: { house_number: '1', road: 'Broadway', borough: 'Manhattan', city: 'New York' },
        extratags: {
          phone: '+1 212 555 0150',
          website: 'https://harbor.example/menu',
          opening_hours: 'Mo-Su 11:00-23:00',
          cuisine: 'seafood',
          rating: '4.6',
          price: '$$'
        }
      }])
    };
  };

  try {
    const response = await invoke({ method: 'POST', headers: {}, body: { lat: 40.713, lng: -74.006, radius: 1400 } });
    assert.strictEqual(response.status, 200);
    assert.strictEqual(response.body.elements.length, 1);
    assert.deepStrictEqual(response.body.elements[0], {
      type: 'node',
      id: 'nominatim-501',
      lat: 40.7128,
      lon: -74.006,
      lng: -74.006,
      name: 'Harbor Table',
      address: '1 Broadway, Manhattan, New York',
      category: 'restaurant',
      distance: 22,
      distanceMeters: 22,
      phone: '+1 212 555 0150',
      rating: 4.6,
      price: '$$',
      website: 'https://harbor.example/menu',
      openingHours: 'Mo-Su 11:00-23:00',
      cuisine: 'seafood',
      mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.7128%2C-74.006',
      tags: {
        name: 'Harbor Table',
        amenity: 'restaurant',
        address: '1 Broadway, Manhattan, New York',
        phone: '+1 212 555 0150',
        website: 'https://harbor.example/menu',
        opening_hours: 'Mo-Su 11:00-23:00',
        cuisine: 'seafood'
      }
    });
    assert(requestedUrl.includes('extratags=1'), 'server must request available POI details');
    assert(requestedUrl.includes('addressdetails=1'), 'server must request structured addresses');
  } finally {
    global.fetch = originalFetch;
  }

  global.fetch = async () => ({
    ok: true,
    text: async () => JSON.stringify([
      { place_id: 700, lat: '40.722', lon: '-74.006', type: 'cafe', display_name: 'Far Cafe, Manhattan' },
      { place_id: 701, lat: '40.7131', lon: '-74.006', type: '', display_name: 'Corner Spot' },
      { place_id: 702, lat: '40.7131', lon: '-74.006', type: '', display_name: ' corner   spot ' },
      { place_id: 703, lat: 'bad', lon: '-74.006', type: 'restaurant', display_name: 'Broken Coordinates' }
    ])
  });
  try {
    const response = await invoke({ method: 'POST', headers: {}, body: { lat: 40.713, lng: -74.006, radius: 1400 } });
    assert.strictEqual(response.status, 200);
    assert.deepStrictEqual(response.body.elements.map(place => place.name), ['Corner Spot', 'Far Cafe']);
    assert.strictEqual(response.body.elements[0].category, 'place');
    assert.strictEqual(response.body.elements[0].address, 'Corner Spot');
    assert(response.body.elements[0].distance < response.body.elements[1].distance, 'nearby results must be nearest first');
  } finally {
    global.fetch = originalFetch;
  }

  const adapterSource = fs.readFileSync(path.join(root, 'nyc-map-adapter.js'), 'utf8');
  const adapterContext = {
    window: {},
    navigator: {},
    AbortController,
    URL,
    Promise,
    setTimeout,
    clearTimeout,
    fetch: async () => ({
      ok: true,
      json: async () => ({ elements: [
        { id: 'far', lat: 40.722, lon: -74.006, name: 'Far Cafe', category: 'restaurant', address: 'Uptown', mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.722%2C-74.006' },
        { id: 'near-a', lat: 40.7131, lng: -74.006, name: 'Corner Spot', category: 'cafe', address: '10 Fulton Street, Manhattan', phone: '+1 212 555 0199', rating: 4.7, price: '$$', website: 'javascript:alert(1)', openingHours: '24/7', cuisine: 'coffee', mapsUrl: 'javascript:alert(2)' },
        { id: 'near-b', lat: 40.7131, lon: -74.006, tags: { name: ' corner   spot ', amenity: 'cafe' } },
        { id: 'broken', lat: 'not-a-number', lon: -74, tags: { name: 'Broken' } }
      ] })
    })
  };
  vm.createContext(adapterContext);
  vm.runInContext(adapterSource, adapterContext);
  const places = await adapterContext.window.MidlaneNYCMap.nearby(40.713, -74.006);
  assert.strictEqual(places.length, 2, 'adapter must drop malformed and duplicate POIs');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(places[0])), {
    id: 'near-a',
    name: 'Corner Spot',
    address: '10 Fulton Street, Manhattan',
    category: 'cafe',
    type: 'cafe',
    lat: 40.7131,
    lng: -74.006,
    distance: '0.0',
    distanceMeters: 11,
    phone: '+1 212 555 0199',
    rating: 4.7,
    price: '$$',
    website: '',
    openingHours: '24/7',
    cuisine: 'coffee',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=40.7131%2C-74.006'
  });
  assert(places[0].distanceMeters < places[1].distanceMeters, 'adapter must keep nearest-first ordering');
  assert(places.every(place => /^https:\/\/www\.google\.com\/maps\/search\//.test(place.mapsUrl)), 'map links must be generated from validated coordinates');

  console.log('POI detail checks passed.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
