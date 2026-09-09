'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const nearby = require(path.join(root, 'api', 'places', 'nearby.js'));

function invoke(body) {
  return new Promise((resolve, reject) => {
    const headers = {};
    const response = {
      statusCode: 200,
      setHeader(name, value) { headers[name.toLowerCase()] = value; },
      end(value) {
        let parsed = {};
        try { parsed = value ? JSON.parse(value) : {}; } catch (error) { return reject(error); }
        resolve({ status: response.statusCode, headers, body: parsed });
      }
    };
    Promise.resolve(nearby({ method: 'POST', headers: {}, body }, response)).catch(reject);
  });
}

function fakePlace(name, lat, lon, placeId) {
  return { place_id: placeId, lat: String(lat), lon: String(lon), type: 'cafe', display_name: `${name}, Manhattan`, namedetails: { name } };
}

async function main() {
  const previousFetch = global.fetch;
  const requestedUrls = [];
  let upstreamMode = 'ok';
  global.fetch = async (url) => {
    requestedUrls.push(String(url));
    if (upstreamMode === 'error') return { ok: false, status: 503, text: async () => 'upstream unavailable' };
    if (upstreamMode === 'invalid') return { ok: true, text: async () => 'not-json' };
    return {
      ok: true,
      text: async () => JSON.stringify([
        fakePlace('Same place', 40.71, -74, 'one'),
        fakePlace('Same place', 40.71, -74, 'two'),
        fakePlace('Other place', 40.711, -74.001, 'three')
      ])
    };
  };

  try {
    const categories = ['all', 'food', 'coffee', 'shopping', 'things'];
    const queries = new Map();
    for (const category of categories) {
      const response = await invoke({ lat: 40.71, lng: -74, radius: 1400, category });
      assert.equal(response.status, 200, `${category} request should succeed`);
      assert.equal(response.body.category, category, `${category} response should identify its category`);
      assert.equal(response.body.group, category, `${category} response should identify its group`);
      assert.equal(response.body.elements.length, 2, `${category} should preserve normalized de-duplicated places`);
      const url = new URL(requestedUrls.at(-1));
      queries.set(category, url.searchParams.get('q'));
      assert(!url.searchParams.get('q').includes('ignore-me'), 'upstream q must come only from the fixed category map');
    }
    assert.equal(new Set(queries.values()).size, categories.length, 'each category must select a distinct fixed upstream query');

    const legacy = await invoke({ lat: 40.71, lng: -74, radius: 1400, q: 'ignore-me' });
    assert.equal(legacy.status, 200, 'legacy request without category should remain supported');
    assert.equal(new URL(requestedUrls.at(-1)).searchParams.get('q'), 'restaurant', 'legacy requests must retain the old restaurant query');
    assert.equal(legacy.body.category, 'food');
    assert.equal(legacy.body.group, 'food');

    for (const invalid of ['restaurant', 'food;DROP TABLE', 'coffee OR shop', '', 42, ['food']]) {
      const response = await invoke({ lat: 40.71, lng: -74, category: invalid });
      assert.equal(response.status, 400, `invalid category ${String(invalid)} must be rejected`);
      assert.equal(response.body.code, 'INVALID_CATEGORY');
    }
    const mismatch = await invoke({ lat: 40.71, lng: -74, category: 'food', filter: 'coffee' });
    assert.equal(mismatch.status, 400, 'conflicting category and filter must be rejected');
    const filter = await invoke({ lat: 40.71, lng: -74, filter: 'coffee' });
    assert.equal(filter.status, 200);
    assert.equal(filter.body.category, 'coffee');

    for (const payload of [
      { lat: 40.71, lng: -74, radius: 99 },
      { lat: 40.71, lng: -74, radius: 2001 },
      { lat: 39, lng: -74, radius: 1400 },
      { lat: 40.71, lng: -75, radius: 1400 }
    ]) {
      const response = await invoke(payload);
      assert.equal(response.status, 400, 'out-of-range location/radius must be rejected');
      assert.equal(response.body.code, 'INVALID_LOCATION');
    }

    upstreamMode = 'error';
    const upstreamError = await invoke({ lat: 40.71, lng: -74, category: 'coffee' });
    assert.equal(upstreamError.status, 502);
    assert.equal(upstreamError.body.code, 'PLACES_UPSTREAM_ERROR');
    upstreamMode = 'invalid';
    const invalidResponse = await invoke({ lat: 40.71, lng: -74, category: 'coffee' });
    assert.equal(invalidResponse.status, 502);
    assert.equal(invalidResponse.body.code, 'PLACES_INVALID_RESPONSE');
    console.log(JSON.stringify({ ok: true, checks: 5 + categories.length }));
  } finally {
    global.fetch = previousFetch;
  }
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
