// GET /api/photo?name=<place name>&lat=<lat>&lon=<lon>
// -> 200 {uri, author, authorUri}  |  404 {error}  |  503 when not configured
//
// Finds a restaurant's photo on Google (Places API, New). Only the last call
// (the photo itself) is billed; finding the place and listing its photos use
// Google's free "IDs only" requests. The key lives in the Vercel env var
// GOOGLE_PLACES_KEY and never reaches the browser. Google's terms don't allow
// storing photos, so nothing is cached except the place-ID lookup (allowed).

const API = 'https://places.googleapis.com/v1';
const placeIds = new Map();          // "name|lat|lon" -> place id (kept while this instance is warm)
const ALLOWED_HOSTS = /^(pintu-nyc\.vercel\.app|pintu-nyc-[a-z0-9-]+\.vercel\.app|localhost(:\d+)?)$/;

async function google(path, key, fieldMask, init = {}) {
  const res = await fetch(API + path, {
    ...init,
    headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': fieldMask, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error('google ' + res.status);
  return res.json();
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) return res.status(503).json({ error: 'photos not configured' });

  // Only our own pages may spend the photo quota.
  const from = req.headers.referer || req.headers.origin || '';
  let host = '';
  try { host = new URL(from).host; } catch (e) { /* no referer */ }
  if (!ALLOWED_HOSTS.test(host)) return res.status(403).json({ error: 'forbidden' });

  const name = String(req.query.name || '').trim().slice(0, 100);
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!name || !(lat > 40.4 && lat < 41.0 && lon > -74.3 && lon < -73.6)) return res.status(400).json({ error: 'bad request' });

  try {
    const cacheKey = name.toLowerCase() + '|' + lat.toFixed(4) + '|' + lon.toFixed(4);
    let id = placeIds.get(cacheKey);
    if (id === undefined) {
      // Free: Text Search returning only the place ID.
      const found = await google('/places:searchText', key, 'places.id', {
        method: 'POST',
        body: JSON.stringify({
          textQuery: name,
          maxResultCount: 1,
          locationBias: { circle: { center: { latitude: lat, longitude: lon }, radius: 120 } },
        }),
      });
      id = (found.places && found.places[0] && found.places[0].id) || '';
      if (placeIds.size > 5000) placeIds.clear();
      placeIds.set(cacheKey, id);
    }
    if (!id) return res.status(404).json({ error: 'no match' });

    // Free: Place Details asking only for photo references.
    const place = await google('/places/' + encodeURIComponent(id), key, 'photos');
    const photo = place.photos && place.photos[0];
    if (!photo) return res.status(404).json({ error: 'no photo' });

    // Billed: the photo itself (Google returns a short-lived image URL).
    const media = await google('/' + photo.name + '/media?maxWidthPx=800&skipHttpRedirect=true', key, '*');
    if (!media.photoUri) return res.status(404).json({ error: 'no photo' });
    const a = (photo.authorAttributions && photo.authorAttributions[0]) || {};
    return res.status(200).json({ uri: media.photoUri, author: a.displayName || '', authorUri: a.uri || '' });
  } catch (err) {
    return res.status(502).json({ error: 'upstream' });
  }
};
