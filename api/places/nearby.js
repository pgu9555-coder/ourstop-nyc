'use strict';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const MAX_BODY = 8 * 1024;
const MAX_UPSTREAM = 1024 * 1024;
const DEFAULT_RADIUS = 1400;
const MAX_RADIUS = 2000;
const LEGACY_CATEGORY = 'food';
// Nominatim does not expose an arbitrary OSM-tag search interface through its
// free-form endpoint. Keep every query server-owned so a client cannot turn q
// into an upstream search/injection vector.
const CATEGORY_DEFINITIONS = Object.freeze({
  // Nominatim treats a space-separated string as one free-form phrase. Keep
  // each request to a stable single term so bounded NYC searches return data;
  // the UI can issue separate requests when the user switches categories.
  all: Object.freeze({ group: 'all', query: 'diner' }),
  food: Object.freeze({ group: 'food', query: 'restaurant' }),
  coffee: Object.freeze({ group: 'coffee', query: 'cafe' }),
  shopping: Object.freeze({ group: 'shopping', query: 'mall' }),
  things: Object.freeze({ group: 'things', query: 'museum' })
});

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('access-control-allow-origin', process.env.ALLOWED_ORIGIN || '*');
  res.setHeader('access-control-allow-headers', 'content-type');
  res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  if (req.body !== undefined) return Promise.resolve(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > MAX_BODY) reject(Object.assign(new Error('Request is too large.'), { code: 'REQUEST_TOO_LARGE' }));
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function numberInRange(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function cleanText(value, maxLength = 240) {
  return String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function safeHttpUrl(value) {
  try {
    const url = new URL(cleanText(value, 1024));
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : '';
  } catch (_) {
    return '';
  }
}

function optionalNumber(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function categorySelection(payload) {
  const hasCategory = Object.prototype.hasOwnProperty.call(payload, 'category');
  const hasFilter = Object.prototype.hasOwnProperty.call(payload, 'filter');
  if (!hasCategory && !hasFilter) {
    return { key: LEGACY_CATEGORY, group: CATEGORY_DEFINITIONS[LEGACY_CATEGORY].group, query: 'restaurant' };
  }
  const read = value => {
    if (typeof value !== 'string') return null;
    const key = value.trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(CATEGORY_DEFINITIONS, key) ? key : null;
  };
  const category = hasCategory ? read(payload.category) : null;
  const filter = hasFilter ? read(payload.filter) : null;
  if ((hasCategory && !category) || (hasFilter && !filter) || (category && filter && category !== filter)) return null;
  const key = category || filter;
  const definition = CATEGORY_DEFINITIONS[key];
  return { key, group: definition.group, query: definition.query };
}

function haversineMeters(aLat, aLng, bLat, bLng) {
  const radians = value => value * Math.PI / 180;
  const latDelta = radians(bLat - aLat);
  const lngDelta = radians(bLng - aLng);
  const h = Math.sin(latDelta / 2) ** 2 + Math.cos(radians(aLat)) * Math.cos(radians(bLat)) * Math.sin(lngDelta / 2) ** 2;
  return Math.round(6371000 * 2 * Math.asin(Math.sqrt(h)));
}

function structuredAddress(item) {
  const address = item && item.address || {};
  const street = [address.house_number, address.road || address.pedestrian].map(part => cleanText(part, 100)).filter(Boolean).join(' ');
  const parts = [street, address.neighbourhood, address.borough, address.city || address.town || address.village]
    .map(part => cleanText(part, 100))
    .filter((part, index, values) => part && values.indexOf(part) === index);
  return cleanText(parts.join(', '), 300) || cleanText(item && item.display_name, 300) || 'New York City';
}

function mapsUrl(lat, lng) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
}

function normalizeNominatimPlace(item, originLat, originLng) {
  const lat = Number(item && item.lat);
  const lng = Number(item && item.lon);
  const extra = item && item.extratags || {};
  const name = cleanText(item && item.namedetails && item.namedetails.name || String(item && item.display_name || '').split(',')[0], 160);
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const category = cleanText(item.type || item.category, 80) || 'place';
  const address = structuredAddress(item);
  const phone = cleanText(extra.phone || extra['contact:phone'], 80);
  const website = safeHttpUrl(extra.website || extra['contact:website']);
  const openingHours = cleanText(extra.opening_hours, 160);
  const cuisine = cleanText(extra.cuisine, 120);
  const rating = optionalNumber(extra.rating || extra.stars, 0, 5);
  const price = cleanText(extra.price || extra.price_range || extra.fee, 40);
  const distance = haversineMeters(originLat, originLng, lat, lng);
  const placeId = cleanText(item.place_id || item.osm_id, 80) || `${lat.toFixed(6)}-${lng.toFixed(6)}-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)}`;
  return {
    type: 'node',
    id: `nominatim-${placeId}`,
    lat,
    lon: lng,
    lng,
    name,
    address,
    category,
    distance,
    distanceMeters: distance,
    phone,
    rating,
    price,
    website,
    openingHours,
    cuisine,
    mapsUrl: mapsUrl(lat, lng),
    tags: {
      name,
      amenity: category,
      address,
      phone,
      website,
      opening_hours: openingHours,
      cuisine
    }
  };
}

function normalizeNominatimPlaces(data, originLat, originLng) {
  const seenIds = new Set();
  const seenLocations = new Set();
  return (Array.isArray(data) ? data : [])
    .slice(0, 36)
    .map(item => normalizeNominatimPlace(item, originLat, originLng))
    .filter(Boolean)
    .sort((left, right) => left.distance - right.distance)
    .filter(place => {
      const locationKey = `${place.name.toLowerCase().replace(/\s+/g, ' ')}|${place.lat.toFixed(4)}|${place.lng.toFixed(4)}`;
      if (seenIds.has(place.id) || seenLocations.has(locationKey)) return false;
      seenIds.add(place.id);
      seenLocations.add(locationKey);
      return true;
    })
    .slice(0, 18);
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method !== 'POST') return send(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Use POST for nearby places.' });
  if (Number(req.headers && req.headers['content-length']) > MAX_BODY) return send(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Request is too large.' });
  try {
    const raw = await readBody(req);
    if (raw.length > MAX_BODY) return send(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Request is too large.' });
    const payload = raw ? JSON.parse(raw) : {};
    const selection = categorySelection(payload);
    if (!selection) return send(res, 400, { ok: false, code: 'INVALID_CATEGORY', message: 'Use one supported nearby category.' });
    const lat = numberInRange(payload.lat, 40.4, 41.2);
    const lng = numberInRange(payload.lng, -74.4, -73.5);
    const radius = numberInRange(payload.radius || DEFAULT_RADIUS, 100, MAX_RADIUS);
    if (lat === null || lng === null || radius === null) return send(res, 400, { ok: false, code: 'INVALID_LOCATION', message: 'Use a valid NYC location and radius.' });
    const latDelta = radius / 111320;
    const lngDelta = radius / (111320 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    const params = new URLSearchParams({
      format: 'jsonv2',
      q: selection.query,
      viewbox: `${lng - lngDelta},${lat + latDelta},${lng + lngDelta},${lat - latDelta}`,
      bounded: '1',
      limit: '18',
      namedetails: '1',
      addressdetails: '1',
      extratags: '1'
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    let upstream;
    try {
      upstream = await fetch(`${NOMINATIM_URL}?${params}`, {
        headers: {
          accept: 'application/json',
          'user-agent': 'Midlane-NYC/1.0 (https://pintu-nyc.vercel.app)'
        },
        signal: controller.signal
      });
    } finally {
      clearTimeout(timer);
    }
    if (!upstream.ok) return send(res, 502, { ok: false, code: 'PLACES_UPSTREAM_ERROR', message: 'Nearby places are temporarily unavailable.' });
    const text = await upstream.text();
    if (text.length > MAX_UPSTREAM) return send(res, 502, { ok: false, code: 'PLACES_RESPONSE_TOO_LARGE', message: 'Nearby places response was too large.' });
    let data;
    try { data = JSON.parse(text); } catch (_) { return send(res, 502, { ok: false, code: 'PLACES_INVALID_RESPONSE', message: 'Nearby places returned invalid data.' }); }
    const elements = normalizeNominatimPlaces(data, lat, lng);
    return send(res, 200, { elements, category: selection.key, group: selection.group });
  } catch (error) {
    const code = error.code === 'REQUEST_TOO_LARGE' ? 'REQUEST_TOO_LARGE' : error.name === 'AbortError' ? 'PLACES_TIMEOUT' : error instanceof SyntaxError ? 'INVALID_JSON' : 'PLACES_SERVICE_ERROR';
    const status = code === 'REQUEST_TOO_LARGE' ? 413 : code === 'INVALID_JSON' ? 400 : 502;
    return send(res, status, { ok: false, code, message: code === 'PLACES_TIMEOUT' ? 'Nearby places timed out.' : error.message || 'Nearby places are unavailable.' });
  }
}

module.exports = handler;
module.exports._test = { numberInRange, normalizeNominatimPlace, normalizeNominatimPlaces, safeHttpUrl, haversineMeters, categorySelection, CATEGORY_DEFINITIONS, MAX_BODY, MAX_UPSTREAM };
