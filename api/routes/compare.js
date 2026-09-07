'use strict';

const NYC_METRO_BOUNDS = Object.freeze({ minLat: 40.15, maxLat: 41.45, minLng: -74.6, maxLng: -72.65 });
const MAX_ROUTE_BODY_BYTES = 32 * 1024;
const MAX_ORIGINS = 8;
const MAX_CANDIDATES = 4;

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(JSON.stringify(data));
}

function validPoint(point) {
  return point && Number.isFinite(Number(point.lat)) && Number.isFinite(Number(point.lng))
    && Math.abs(Number(point.lat)) <= 90 && Math.abs(Number(point.lng)) <= 180;
}

function validNYCPoint(point) {
  if (!validPoint(point)) return false;
  const lat = Number(point.lat);
  const lng = Number(point.lng);
  return lat >= NYC_METRO_BOUNDS.minLat && lat <= NYC_METRO_BOUNDS.maxLat
    && lng >= NYC_METRO_BOUNDS.minLng && lng <= NYC_METRO_BOUNDS.maxLng;
}

function requestBody(req) {
  const declaredLength = Number(req.headers && (req.headers['content-length'] || req.headers['Content-Length']) || 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_ROUTE_BODY_BYTES) {
    const error = new Error('Route request is too large.');
    error.code = 'ROUTE_REQUEST_TOO_LARGE';
    error.status = 413;
    throw error;
  }
  const source = req.body;
  if (source == null || source === '') throw Object.assign(new Error('Invalid route request.'), { status: 400 });
  let raw = Buffer.isBuffer(source) ? source.toString('utf8') : typeof source === 'string' ? source : JSON.stringify(source);
  if (Buffer.byteLength(raw, 'utf8') > MAX_ROUTE_BODY_BYTES) {
    const error = new Error('Route request is too large.');
    error.code = 'ROUTE_REQUEST_TOO_LARGE';
    error.status = 413;
    throw error;
  }
  try { return typeof source === 'object' && !Buffer.isBuffer(source) ? source : JSON.parse(raw); }
  catch (_) { throw Object.assign(new Error('Invalid route request.'), { status: 400 }); }
}

function seconds(value) {
  const match = String(value || '').match(/^([0-9.]+)s$/);
  return match ? Math.max(1, Math.round(Number(match[1]) / 60)) : null;
}

function waypoint(point) {
  return { location: { latLng: { latitude: Number(point.lat), longitude: Number(point.lng) } } };
}

function taxiEstimate(distanceMiles, durationMinutes) {
  const metered = 5.25 + distanceMiles * 3.5 + durationMinutes * 0.32;
  return { low: Math.max(8, Math.round(metered * 0.9)), high: Math.max(12, Math.round(metered * 1.35 + 4)) };
}

async function googleRoute(key, origin, destination, mode) {
  const body = { origin: waypoint(origin), destination: waypoint(destination), travelMode: mode, units: 'IMPERIAL' };
  if (mode === 'DRIVE') body.routingPreference = 'TRAFFIC_AWARE';
  if (mode === 'TRANSIT') body.transitPreferences = { allowedTravelModes: ['SUBWAY'] };
  const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'x-goog-fieldmask': 'routes.duration,routes.distanceMeters,routes.legs.steps.transitDetails' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error && data.error.message || 'Google Routes request failed.');
  const route = data.routes && data.routes[0];
  if (!route) return null;
  const minutes = seconds(route.duration);
  const miles = Math.round((Number(route.distanceMeters || 0) / 1609.344) * 10) / 10;
  if (mode === 'DRIVE') return { minutes, distanceMiles: miles, estimate: taxiEstimate(miles, minutes || 0) };
  const steps = ((route.legs && route.legs[0] && route.legs[0].steps) || []).filter((step) => step.transitDetails);
  const lines = steps.map((step) => step.transitDetails && step.transitDetails.transitLine && step.transitDetails.transitLine.nameShort).filter(Boolean);
  return { minutes, distanceMiles: miles, transfers: Math.max(0, steps.length - 1), lines: [...new Set(lines)].slice(0, 5) };
}

async function handler(req, res) {
  if (req.method !== 'POST') { res.setHeader('allow', 'POST'); return send(res, 405, { message: 'Method not allowed' }); }
  if (!process.env.GOOGLE_MAPS_API_KEY) return send(res, 503, { code: 'ROUTES_NOT_CONFIGURED', message: 'Live taxi and subway routing has not been connected yet.' });
  let body;
  try { body = requestBody(req); } catch (error) { return send(res, error.status || 400, { code: error.code, message: error.message }); }
  const origins = Array.isArray(body.origins) ? body.origins : [];
  const candidates = Array.isArray(body.candidates) ? body.candidates : [];
  if (origins.length < 2 || origins.length > MAX_ORIGINS || candidates.length < 1 || candidates.length > MAX_CANDIDATES) {
    return send(res, 400, { code: 'ROUTE_LIMIT_EXCEEDED', message: `Use 2-${MAX_ORIGINS} starting points and 1-${MAX_CANDIDATES} meeting options.` });
  }
  if (!origins.every(validNYCPoint) || !candidates.every(validNYCPoint)) {
    return send(res, 400, { code: 'ROUTE_OUTSIDE_NYC_METRO', message: 'All starting points and meeting options must be within the New York metropolitan area.' });
  }
  try {
    const results = [];
    for (const candidate of candidates) {
      const taxi = [];
      const subway = [];
      for (const origin of origins) {
        const pair = await Promise.all([googleRoute(process.env.GOOGLE_MAPS_API_KEY, origin, candidate, 'DRIVE'), googleRoute(process.env.GOOGLE_MAPS_API_KEY, origin, candidate, 'TRANSIT')]);
        taxi.push(pair[0]);
        subway.push(pair[1]);
      }
      results.push({ id: candidate.id || '', taxi, subway });
    }
    return send(res, 200, { provider: 'Google Routes', generatedAt: new Date().toISOString(), candidates: results });
  } catch (error) { return send(res, 502, { code: 'ROUTES_UPSTREAM_FAILED', message: error.message || 'Live routing is temporarily unavailable.' }); }
}

handler._limits = { MAX_ROUTE_BODY_BYTES, MAX_ORIGINS, MAX_CANDIDATES, NYC_METRO_BOUNDS };
module.exports = handler;
