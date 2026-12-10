/* Pintu NYC — free place data.
 *   geocode():  addresses -> coordinates (OpenStreetMap Nominatim)
 *   venues():   restaurants / bars / cafés near a point (OpenStreetMap Overpass)
 * Both services are free and keyless but rate-limited, so calls are made
 * only on explicit user actions and results are cached per session.
 */
(function (root) {
  'use strict';

  // Bounding box around the five boroughs.
  var NYC_VIEWBOX = '-74.2591,40.9176,-73.7004,40.4774';
  var NOMINATIM = 'https://nominatim.openstreetmap.org/search';
  // Public Overpass mirrors, tried in order. Each gets a short time limit so a
  // stalled server falls through to the next instead of spinning forever.
  var OVERPASS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
  var OVERPASS_WAIT_MS = 8000;
  var cache = {};

  async function geocode(query) {
    var q = (query || '').trim();
    if (!q) return [];
    if (cache['g:' + q]) return cache['g:' + q];
    var url = NOMINATIM + '?format=jsonv2&addressdetails=1&limit=5&countrycodes=us&bounded=1' +
      '&viewbox=' + NYC_VIEWBOX + '&q=' + encodeURIComponent(q);
    var res = await fetch(url, { headers: { 'Accept-Language': 'en' } });
    if (!res.ok) throw new Error('Address search is busy, try again in a moment.');
    var list = (await res.json()).map(function (r) {
      var a = r.address || {};
      var street = [a.house_number, a.road].filter(Boolean).join(' ');
      var area = a.neighbourhood || a.suburb || a.city_district || a.borough || a.city || '';
      return {
        label: [street || r.name || r.display_name.split(',')[0], area].filter(Boolean).join(', '),
        full: r.display_name,
        lat: parseFloat(r.lat),
        lon: parseFloat(r.lon),
      };
    });
    cache['g:' + q] = list;
    return list;
  }

  var KINDS = {
    food: ['restaurant', 'fast_food', 'food_court'],
    drinks: ['bar', 'pub', 'biergarten'],
    coffee: ['cafe', 'ice_cream'],
  };

  function cleanCuisine(c) {
    if (!c) return '';
    return c.split(';').slice(0, 2).map(function (x) {
      x = x.replace(/_/g, ' ').trim();
      return x.charAt(0).toUpperCase() + x.slice(1);
    }).join(' · ');
  }

  // Places near a subway stop, prebuilt from NYC health inspection data
  // (scripts/build_places.py) and served from this site, so the food deck
  // works even when every public Overpass server is down.
  async function stopPlaces(stationId) {
    var key = 's:' + stationId;
    if (cache[key]) return cache[key];
    // ?v= skips copies phones cached under the old one-day cache rule.
    var id = encodeURIComponent(stationId);
    var both = await Promise.all([
      fetch('data/places/' + id + '.json?v=3'),
      fetch('data/fun/' + id + '.json?v=1').catch(function () { return null; }),
      loadChains(),
    ]);
    var chainSet = both[2];
    var res = both[0];
    if (!res.ok) throw new Error('HTTP ' + res.status);
    var d = await res.json();
    var fun = [];
    if (both[1] && both[1].ok) {
      try {
        fun = ((await both[1].json()).p || []).map(function (r) {
          return { id: 'f' + r[0], name: r[1], kind: 'fun', cuisine: r[2], address: r[3], grade: '',
            lat: r[5], lon: r[6], meters: r[7], src: 'nyc', hours: r[8] || '', website: safeUrl(r[9]), image: safeImg(r[10]),
            book: safeUrl(r[11]), group: FUN_LEAF[r[2]] || 'bar', adults: !!ADULTS_ONLY[r[2]] };
        });
      } catch (e) { fun = []; }
    }
    var list = (d.p || []).map(function (r) {
      return { id: 'n' + r[0], name: r[1], kind: 'restaurant', cuisine: r[2], address: r[3], grade: r[4],
        lat: r[5], lon: r[6], meters: r[7], src: 'nyc',
        // Added by build_extras.py from OpenStreetMap and the place's own website.
        hours: r[8] || '', website: safeUrl(r[9]), image: safeImg(r[10]), book: safeUrl(r[11]), group: groupOf(r[2], '', r[1]) };
    });
    // The city sometimes has two inspection records for one place; show it once.
    var seenName = {};
    list = list.filter(function (v) {
      var k = v.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (seenName[k]) return false;
      seenName[k] = true;
      return true;
    });
    // Obvious retail doesn't belong under Café / Dessert; one venue listed in
    // both the food deck and Night out shows once.
    list = list.filter(function (v) { return !isRetail(v); });
    list = dedupeVenues(list.concat(fun));
    // Richest cards first, chains last (see orderVenues).
    list = orderVenues(list, chainSet);
    cache[key] = list;
    return list;
  }

  // Shops and big chains that the health inspection files under Coffee/Tea or
  // Bakery but that aren't somewhere to meet friends. Only checked for Café & Dessert.
  var RETAIL_NAMES = /\b(nespresso|barnes\s*(&|and)?\s*noble|starbucks|dunkin|tim hortons?|krispy kreme|duane reade|walgreens|cvs|7[- ]?eleven|whole foods|trader joe'?s|apple store|target|walmart|costco|ikea)\b/i;
  function isRetail(v) {
    var g = v && v.group, top = PARENT[g] || g;
    return (top === 'cafe' || top === 'dessert') && RETAIL_NAMES.test(v.name || '');
  }

  function normName(n) {
    return String(n == null ? '' : n).toLowerCase().replace(/&/g, ' and ').replace(/['\u2019]/g, '').replace(/[^a-z0-9]+/g, '');
  }
  function metersBetween(a, b) {
    var R = 6371000, rad = Math.PI / 180;
    var dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function sameVenueName(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    var short = a.length <= b.length ? a : b, long = short === a ? b : a;
    return short.length >= 5 && long.indexOf(short) === 0;   // "flightclub" / "flightclubdarts"
  }
  function richness(v) { return (v.image ? 2 : 0) + (v.hours ? 1 : 0) + (v.kind === 'fun' ? 0.5 : 0); }
  /** Drops a venue when another one with the same (or prefix-same) normalized
   *  name lies within 100 m. Keeps the card with the photo / hours (a night-out
   *  entry wins a tie); order of the survivors is unchanged. */
  function dedupeVenues(list) {
    var out = [];
    (list || []).forEach(function (v) {
      var key = normName(v.name), hit = -1;
      for (var i = 0; i < out.length; i++) {
        var o = out[i];
        if (sameVenueName(key, o.key) && o.v.lat != null && v.lat != null && metersBetween(o.v, v) <= 100) { hit = i; break; }
      }
      if (hit < 0) out.push({ v: v, key: key });
      else if (richness(v) > richness(out[hit].v)) out[hit] = { v: v, key: key };
    });
    return out.map(function (o) { return o.v; });
  }

  // Friendly names for the raw NYC health-inspection cuisine labels.
  var CUISINE_LABEL = {
    'Soups/Salads/Sandwiches': 'Sandwiches & salads', 'Sandwiches/Salads/Mixed Buffet': 'Sandwiches & salads',
    'Soups': 'Soups', 'Sandwiches': 'Sandwiches', 'Salads': 'Salads',
    'Bakery Products/Desserts': 'Bakery', 'Frozen Desserts': 'Ice cream & frozen treats', 'Nuts/Confectionary': 'Sweets',
    'Coffee/Tea': 'Coffee', 'Juice, Smoothies, Fruit Salads': 'Juice & smoothies', 'Bagels/Pretzels': 'Bagels',
    'Pancakes/Waffles': 'Pancakes & waffles', 'Hamburgers': 'Burgers', 'Hotdogs': 'Hot dogs', 'Hotdogs/Pretzels': 'Hot dogs',
    'Pizza': 'Pizza', 'Chicken': 'Chicken', 'Donuts': 'Donuts', 'Barbecue': 'BBQ', 'Steakhouse': 'Steakhouse',
    'Asian/Asian Fusion': 'Asian fusion', 'Chinese/Japanese': 'Chinese & Japanese', 'Chinese/Cuban': 'Chinese & Cuban',
    'Latin American': 'Latin', 'Tex-Mex': 'Tex-Mex', 'Jewish/Kosher': 'Jewish deli', 'Creole/Cajun': 'Cajun & Creole',
    'Other': 'Eatery', 'Fusion': 'Fusion', 'New American': 'New American', 'New French': 'French', 'Haute Cuisine': 'Fine dining',
    'Southeast Asian': 'Southeast Asian', 'Soul Food': 'Soul food', 'Eastern European': 'Eastern European',
  };
  /** "Soups/Salads/Sandwiches" -> "Sandwiches & salads"; unknown labels pass through ('' for none). */
  function cuisineLabel(c) {
    c = String(c == null ? '' : c).trim();
    if (!c) return '';
    if (CUISINE_LABEL[c]) return CUISINE_LABEL[c];
    return c.indexOf('/') >= 0 ? c.split('/').map(function (x) { return CUISINE_LABEL[x] || x; }).join(' & ') : c;
  }

  /** Chain-matching key; same as chain_key() in scripts/build_places.py:
   *  "CHIPOTLE MEXICAN GRILL #2134" -> "chipotle mexican grill". */
  function chainKey(name) {
    return String(name == null ? '' : name).toLowerCase().replace(/['\u2019]/g, '')
      .replace(/[^a-z0-9]+/g, ' ').trim().replace(/(\s+\d+)+$/, '');
  }

  // data/chains.json (written by build_places.py): names at 8+ NYC addresses.
  // Fetched once per page load; a missing or broken file means no chains are marked.
  var chainsPromise = null;
  function loadChains() {
    if (!chainsPromise) {
      chainsPromise = Promise.resolve()
        .then(function () { return fetch('data/chains.json?v=1'); })
        .then(function (r) { return r.ok ? r.json() : []; })
        .then(function (a) { return new Set(Array.isArray(a) ? a : []); })
        .catch(function () { return new Set(); });
    }
    return chainsPromise;
  }

  /** Deck order: places with a photo, then with hours, then the rest (all
   *  non-chains), then every chain. Distance (input) order is kept within each
   *  tier, and chains keep it among themselves. Sets v.chain on each venue
   *  (night-out entries are never chains) and returns a new array. */
  function orderVenues(list, chainSet) {
    var set = chainSet || new Set();
    var rank = function (v) { return v.chain ? 3 : v.image ? 0 : v.hours ? 1 : 2; };
    return (list || []).map(function (v, i) {
      v.chain = v.kind !== 'fun' && set.has(chainKey(v.name));
      return [v, i];
    }).sort(function (a, b) { return rank(a[0]) - rank(b[0]) || a[1] - b[1]; })
      .map(function (x) { return x[0]; });
  }

  async function venues(lat, lon, kind, radius, stationId) {
    if (stationId && (kind || 'food') === 'food') {
      try {
        var local = await stopPlaces(stationId);
        if (local.length) return local;
      } catch (e) { /* fall back to Overpass below */ }
    }
    return overpassVenues(lat, lon, kind, radius);
  }

  async function overpassVenues(lat, lon, kind, radius) {
    var key = ['v', lat.toFixed(4), lon.toFixed(4), kind, radius].join(':');
    if (cache[key]) return cache[key];
    var amen = (KINDS[kind] || KINDS.food).join('|');
    var q = '[out:json][timeout:8];nwr["amenity"~"^(' + amen + ')$"]["name"](around:' + (radius || 600) + ',' +
      lat + ',' + lon + ');out center tags 80;';
    var lastErr;
    for (var i = 0; i < OVERPASS.length; i++) {
      try {
        var ctrl = root.AbortController ? new AbortController() : null;
        var timer = ctrl && setTimeout(function () { ctrl.abort(); }, OVERPASS_WAIT_MS);
        var data;
        try {
          var res = await fetch(OVERPASS[i], { method: 'POST', body: 'data=' + encodeURIComponent(q),
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: ctrl && ctrl.signal });
          if (!res.ok) throw new Error('HTTP ' + res.status);
          data = await res.json();
        } finally { if (timer) clearTimeout(timer); }
        if (!data || !data.elements) throw new Error('bad response');
        var list = data.elements.map(function (el) {
          var t = el.tags || {}, vlat = el.lat || (el.center && el.center.lat), vlon = el.lon || (el.center && el.center.lon);
          return {
            id: el.type[0] + el.id,
            name: t.name,
            kind: t.amenity,
            cuisine: cleanCuisine(t.cuisine),
            hours: t.opening_hours || '',
            website: safeUrl(t.website || t['contact:website']),
            lat: vlat, lon: vlon,
            meters: Math.round(root.PintuSubway.haversineM(lat, lon, vlat, vlon)),
            group: groupOf(t.cuisine || '', t.amenity, t.name),
          };
        }).filter(function (v) { return v.name && v.lat; })
          .sort(function (a, b) { return a.meters - b.meters; });
        cache[key] = list;
        return list;
      } catch (e) { lastErr = e.name === 'AbortError' ? new Error('timed out') : e; }
    }
    throw new Error('Couldn\'t load places nearby (' + (lastErr && lastErr.message) + '). Try again in a moment.');
  }

  // Food groups for the filter chips. GROUP_OF mirrors GROUPS in
  // scripts/build_places.py (DOHMH cuisine names); OSM cuisines fall back to keywords.
  var GROUPS = [
    { id: 'asian', label: 'Asian', subs: ['chinese', 'japanese', 'korean', 'sea', 'asianfusion'] },
    { id: 'pizza', label: 'Pizza & Italian' }, { id: 'american', label: 'American' }, { id: 'latin', label: 'Latin' },
    { id: 'mideast', label: 'Middle Eastern' }, { id: 'indian', label: 'Indian' }, { id: 'european', label: 'European' },
    { id: 'seafood', label: 'Seafood' }, { id: 'healthy', label: 'Healthy & Veggie' },
    { id: 'cafe', label: 'Café & Brunch' }, { id: 'dessert', label: 'Dessert' },
    { id: 'fun', label: 'Night out', subs: ['bar', 'karaoke', 'games', 'shows', 'club'] },
  ];
  var SUB_LABEL = { chinese: 'Chinese', japanese: 'Japanese', korean: 'Korean', sea: 'Thai & SE Asian', asianfusion: 'Asian Fusion',
    bar: 'Bars', karaoke: 'Karaoke', games: 'Games', shows: 'Shows & music', club: 'Clubs' };
  var PARENT = {};
  GROUPS.forEach(function (g) { (g.subs || []).forEach(function (k) { PARENT[k] = g.id; }); });
  var NOT_MEALS = { cafe: true, dessert: true, fun: true };   // only shown when picked
  // Activity types written by scripts/build_fun.py -> Night out sub-group.
  var FUN_LEAF = { 'Bar': 'bar', 'Karaoke': 'karaoke', 'Bowling': 'games', 'Billiards': 'games', 'Arcade': 'games',
    'Escape room': 'games', 'Mini golf': 'games', 'Comedy': 'shows', 'Live music': 'shows', 'Cinema': 'shows', 'Club': 'club' };
  var ADULTS_ONLY = { 'Bar': true, 'Club': true };
  var GROUP_CUISINES = {
    chinese: ['Chinese', 'Chinese/Cuban'], japanese: ['Japanese', 'Chinese/Japanese'], korean: ['Korean'],
    sea: ['Thai', 'Southeast Asian', 'Filipino', 'Indonesian'], asianfusion: ['Asian/Asian Fusion'],
    pizza: ['Pizza', 'Italian'],
    american: ['American', 'New American', 'Hamburgers', 'Chicken', 'Barbecue', 'Steakhouse', 'Soul Food', 'Hotdogs',
      'Hotdogs/Pretzels', 'Californian', 'Southwestern', 'Cajun', 'Creole', 'Creole/Cajun', 'Sandwiches'],
    latin: ['Mexican', 'Tex-Mex', 'Latin American', 'Caribbean', 'Peruvian', 'Brazilian', 'Spanish', 'Chilean', 'Chimichurri'],
    mideast: ['Middle Eastern', 'Mediterranean', 'Greek', 'Turkish', 'Lebanese', 'Moroccan', 'Egyptian', 'Iranian', 'Afghan', 'Armenian'],
    indian: ['Indian', 'Bangladeshi', 'Pakistani'],
    european: ['French', 'New French', 'Tapas', 'Basque', 'Irish', 'German', 'Eastern European', 'Russian', 'Polish', 'Czech',
      'Portuguese', 'English', 'Scandinavian', 'Continental', 'Haute Cuisine', 'Australian'],
    seafood: ['Seafood'],
    healthy: ['Salads', 'Vegan', 'Vegetarian', 'Hawaiian', 'Polynesian', 'Juice, Smoothies, Fruit Salads',
      'Soups/Salads/Sandwiches', 'Sandwiches/Salads/Mixed Buffet', 'Soups'],
    cafe: ['Coffee/Tea', 'Bagels/Pretzels', 'Pancakes/Waffles'],
    dessert: ['Bakery Products/Desserts', 'Frozen Desserts', 'Donuts', 'Nuts/Confectionary'],
  };
  var GROUP_OF = {};
  Object.keys(GROUP_CUISINES).forEach(function (g) { GROUP_CUISINES[g].forEach(function (c) { GROUP_OF[c] = g; }); });
  var KEYWORDS = [
    [/chinese|dim sum|szechuan|sichuan|cantonese|hot ?pot/i, 'chinese'], [/japanese|sushi|ramen|izakaya/i, 'japanese'],
    [/korean/i, 'korean'], [/thai|vietnam|pho|filipino|malaysian|indonesian/i, 'sea'], [/asian/i, 'asianfusion'],
    [/pizza|italian/i, 'pizza'], [/mexican|taco|latin|caribbean|peruvian|brazil|spanish|cuban/i, 'latin'],
    [/burger|american|chicken|bbq|barbecue|steak|diner|wings/i, 'american'],
    [/greek|turkish|lebanese|middle.?eastern|mediterranean|falafel|kebab/i, 'mideast'],
    [/indian|pakistan|bangladesh|nepal/i, 'indian'], [/french|german|irish|polish|russian|tapas|european/i, 'european'],
    [/seafood|fish|oyster/i, 'seafood'], [/salad|vegan|vegetarian|poke|juice/i, 'healthy'],
    [/coffee|cafe|bagel|sandwich|brunch|breakfast/i, 'cafe'], [/ice.?cream|dessert|bakery|donut|cake|gelato/i, 'dessert'],
  ];
  // A few names say what a place is better than its DOHMH cuisine does
  // ("Osteria Figa" filed as Seafood, a bagel shop filed as Bakery/Desserts).
  // Checked first, in order. Same list as NAME_RULES in scripts/build_places.py.
  var NAME_RULES = [
    [/\b(osteria|trattoria|ristorante|pizzeria|enoteca)\b/i, 'pizza'],
    [/\bbagels?\b/i, 'cafe'],
    [/\b(sushi|ramen|izakaya|omakase)\b/i, 'japanese'],
    [/\btaqueria\b/i, 'latin'],
    [/\bdim sum\b/i, 'chinese'],
  ];
  function nameGroup(name) {
    for (var i = 0; i < NAME_RULES.length; i++) if (NAME_RULES[i][0].test(name || '')) return NAME_RULES[i][1];
    return '';
  }
  function groupOf(cuisine, kind, name) {
    var byName = nameGroup(name);
    if (byName) return byName;
    if (GROUP_OF[cuisine]) return GROUP_OF[cuisine];
    if (kind === 'cafe') return 'cafe';
    if (kind === 'ice_cream') return 'dessert';
    for (var i = 0; i < KEYWORDS.length; i++) if (KEYWORDS[i][0].test(cuisine || '')) return KEYWORDS[i][1];
    return 'other';
  }
  function topGroup(leaf) { return PARENT[leaf] || leaf; }

  // Links from data (OSM tags, scraped sites) go into href, so only http(s) is allowed.
  // Photos are our own mirrored copy (img/p/<16 hex>.webp, same origin) or, until
  // a data build has mirrored them, an https URL.
  function safeImg(u) {
    u = String(u == null ? '' : u).trim();
    return /^img\/p\/[0-9a-f]{16}\.webp$/.test(u) || /^https:\/\//i.test(u) ? u : '';
  }
  function safeUrl(u) {
    u = String(u == null ? '' : u).trim();
    return /^https?:\/\//i.test(u) ? u : '';
  }

  // Only these count as somewhere you can actually book a table.
  function isBookingUrl(u) {
    try {
      var x = new URL(u), h = x.hostname.toLowerCase().replace(/^www\./, '');
      if (/(^|\.)(resy\.com|opentable\.com|exploretock\.com|tock\.com|sevenrooms\.com)$/.test(h)) return true;
      return /(^|\.)yelp\.com$/.test(h) && /^\/reservations/.test(x.pathname);
    } catch (e) { return false; }
  }

  function googleMapsLink(v) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(v.address ? v.name + ', ' + v.address + ', New York' : v.name + ' ' + v.lat + ',' + v.lon);
  }

  // data/meta.json ({updated, places, fun, photos}) is written by the monthly
  // data workflow. Fetched once per page load; the browser caches it (/data/ is max-age=3600).
  var meta = null, metaLoading = false;
  function updatedText() {
    return meta && /^\d{4}-\d{2}-\d{2}$/.test(meta.updated) ? 'Places data updated ' + meta.updated + '.' : '';
  }
  function loadMeta() {
    if (meta || metaLoading || typeof fetch !== 'function') return;
    metaLoading = true;
    fetch('data/meta.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (m) {
      meta = m || {};
      var t = updatedText();
      if (t && root.document) {
        root.document.querySelectorAll('[data-places-updated]').forEach(function (el) { el.textContent = ' ' + t; });
      }
    }).catch(function () { meta = {}; });
  }
  /** Footer snippet: ' Places data updated YYYY-MM-DD.' once data/meta.json has loaded
   *  (an empty placeholder until then, filled in place when the fetch returns). */
  function dataUpdatedHTML() {
    loadMeta();
    var t = updatedText();
    return '<span data-places-updated>' + (t ? ' ' + t : '') + '</span>';
  }

  root.PintuPlaces = { geocode: geocode, venues: venues, googleMapsLink: googleMapsLink, safeUrl: safeUrl, safeImg: safeImg, KINDS: KINDS,
    GROUPS: GROUPS, SUB_LABEL: SUB_LABEL, NOT_MEALS: NOT_MEALS, GROUP_OF: GROUP_OF, groupOf: groupOf, nameGroup: nameGroup, topGroup: topGroup,
    cuisineLabel: cuisineLabel, isBookingUrl: isBookingUrl, dedupeVenues: dedupeVenues, isRetail: isRetail,
    dataUpdatedHTML: dataUpdatedHTML, chainKey: chainKey, orderVenues: orderVenues };
})(window);
