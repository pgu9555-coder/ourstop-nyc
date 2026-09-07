'use strict';

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const MAX_BODY = 8 * 1024;
const MAX_UPSTREAM = 1024 * 1024;
const DEFAULT_RADIUS = 1400;
const MAX_RADIUS = 2000;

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

async function handler(req, res) {
  if (req.method === 'OPTIONS') return send(res, 204, {});
  if (req.method !== 'POST') return send(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Use POST for nearby places.' });
  if (Number(req.headers && req.headers['content-length']) > MAX_BODY) return send(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Request is too large.' });
  try {
    const raw = await readBody(req);
    if (raw.length > MAX_BODY) return send(res, 413, { ok: false, code: 'REQUEST_TOO_LARGE', message: 'Request is too large.' });
    const payload = raw ? JSON.parse(raw) : {};
    const lat = numberInRange(payload.lat, 40.4, 41.2);
    const lng = numberInRange(payload.lng, -74.4, -73.5);
    const radius = numberInRange(payload.radius || DEFAULT_RADIUS, 100, MAX_RADIUS);
    if (lat === null || lng === null || radius === null) return send(res, 400, { ok: false, code: 'INVALID_LOCATION', message: 'Use a valid NYC location and radius.' });
    const latDelta = radius / 111320;
    const lngDelta = radius / (111320 * Math.max(0.2, Math.cos(lat * Math.PI / 180)));
    const params = new URLSearchParams({
      format: 'jsonv2',
      q: 'restaurant',
      viewbox: `${lng - lngDelta},${lat + latDelta},${lng + lngDelta},${lat - latDelta}`,
      bounded: '1',
      limit: '18',
      namedetails: '1'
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
    const elements = (Array.isArray(data) ? data : []).slice(0, 18).map(item => ({
      type: 'node',
      id: `nominatim-${item.place_id}`,
      lat: Number(item.lat),
      lon: Number(item.lon),
      tags: {
        name: item.namedetails && item.namedetails.name || String(item.display_name || '').split(',')[0],
        amenity: item.type || item.category || 'restaurant'
      }
    })).filter(item => item.tags.name && Number.isFinite(item.lat) && Number.isFinite(item.lon));
    return send(res, 200, { elements });
  } catch (error) {
    const code = error.code === 'REQUEST_TOO_LARGE' ? 'REQUEST_TOO_LARGE' : error.name === 'AbortError' ? 'PLACES_TIMEOUT' : error instanceof SyntaxError ? 'INVALID_JSON' : 'PLACES_SERVICE_ERROR';
    const status = code === 'REQUEST_TOO_LARGE' ? 413 : code === 'INVALID_JSON' ? 400 : 502;
    return send(res, status, { ok: false, code, message: code === 'PLACES_TIMEOUT' ? 'Nearby places timed out.' : error.message || 'Nearby places are unavailable.' });
  }
}

module.exports = handler;
module.exports._test = { numberInRange, MAX_BODY, MAX_UPSTREAM };
