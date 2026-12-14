// Pintu NYC tests. Run: node nyc/tests/run.js
const assert = require('assert');
const path = require('path');
const { Subway } = require('../js/subway.js');
const Split = require('../js/split.js');
const data = require('../data/subway.json');
const venues = require('../data/venues.json');

let failed = 0;
function test(name, fn) {
  try { fn(); console.log('ok   ' + name); }
  catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
}

const sw = new Subway(data);
sw.setPlaces(venues);
const name = (i) => sw.stations[i].name;
const station = (q) => sw.searchStations(q)[0].station;
const minutes = (a, b) => sw.timesFrom({ station: station(a) }).time[station(b)] / 60;
const top = (people) => sw.fairMeet(people, 3).map((o) => name(o.station));

const LIC = { lat: 40.7447, lon: -73.9485 };

// --- travel times stay realistic -------------------------------------------
test('Times Sq to Union Sq is under 12 min', () => assert(minutes('Times Sq', '14 St-Union Sq') < 12));
test('Bedford Av to Times Sq is 15-30 min', () => { const m = minutes('Bedford Av', 'Times Sq'); assert(m > 15 && m < 30, m); });
test('St George reaches Manhattan via the ferry', () => {
  const r = sw.timesFrom({ station: station('St George') });
  const legs = r.path(station('Wall St'));
  assert(legs.some((l) => sw.routes[l.route].id === 'FERRY'), JSON.stringify(legs));
});
test('arriving at a transfer station does not add a phantom ride', () => {
  const r = sw.timesFrom({ lat: 40.6993, lon: -73.9115 });
  const legs = r.path(station('14 St-Union Sq'));
  assert(legs.every((l) => l.from !== l.to), JSON.stringify(legs));
});

// --- time periods -------------------------------------------------------------
test('late night is slower than weekday daytime', () => {
  const o = { lat: 40.6993, lon: -73.9115 }, d = station('14 St-Union Sq');
  const day = sw.timesFrom(o, 'wkday_day').time[d], night = sw.timesFrom(o, 'night').time[d];
  assert(night > day + 5 * 60, `day ${day / 60} night ${night / 60}`);
});
test('no B or W trains on Saturday', () => {
  const r = sw.timesFrom({ station: station('Coney Island') }, 'sat_day');
  const legs = r.path(station('Times Sq'));
  assert(legs.every((l) => !['B', 'W'].includes(sw.routes[l.route].label)), JSON.stringify(legs));
});
test('periodFor maps NYC day/time to periods', () => {
  const P = Subway.periodFor;
  assert.strictEqual(P({ dow: 3, min: 12 * 60 }), 'wkday_day');
  assert.strictEqual(P({ dow: 5, min: 20 * 60 }), 'wkday_eve');
  assert.strictEqual(P({ dow: 6, min: 20 * 60 }), 'sat_eve');
  assert.strictEqual(P({ dow: 0, min: 13 * 60 }), 'sun_day');
  assert.strictEqual(P({ dow: 6, min: 2 * 60 }), 'night');
});
test('every period gives three options', () => {
  for (const p of sw.periods) assert.strictEqual(sw.fairMeet([LIC, { lat: 40.7196, lon: -73.8448 }], 3, p.id).length, 3, p.id);
});

// --- meetup ranking: fair, and somewhere worth going ------------------------
test('Bushwick + UWS + Astoria -> Union Sq first', () =>
  assert.strictEqual(top([{ lat: 40.6993, lon: -73.9115 }, { lat: 40.7784, lon: -73.9819 }, { lat: 40.7701, lon: -73.9180 }])[0], '14 St-Union Sq'));
test('LIC + Forest Hills stays in Queens, Jackson Hts first', () =>
  assert.strictEqual(top([LIC, { lat: 40.7196, lon: -73.8448 }])[0], 'Jackson Hts-Roosevelt Av'));
test('LIC + Astoria stays in Queens (not Midtown)', () => {
  const o = sw.fairMeet([LIC, { lat: 40.7644, lon: -73.9235 }], 3)[0];
  const st = sw.stations[o.station];
  assert(st.lon > -73.945 && st.lat > 40.74, st.name);  // east of the East River, north of Brooklyn
});
test('every suggestion has enough places to eat', () => {
  for (const o of sw.fairMeet([LIC, { lat: 40.7596, lon: -73.8303 }], 3)) assert(sw.stations[o.station].places.count >= 40, name(o.station));
});
test('suggestions are in different neighborhoods (>= 900 m apart)', () => {
  const o = sw.fairMeet([LIC, { lat: 40.7023, lon: -73.8008 }], 3).map((x) => sw.stations[x.station]);
  for (let i = 0; i < o.length; i++) for (let j = i + 1; j < o.length; j++)
    assert(require('../js/subway.js').haversineM(o[i].lat, o[i].lon, o[j].lat, o[j].lon) >= 900);
});
test('works without place data (time-only)', () => {
  const plain = new Subway(data);
  assert.strictEqual(plain.fairMeet([LIC, { lat: 40.7196, lon: -73.8448 }], 3).length, 3);
});

// --- bill split --------------------------------------------------------------
test('$120, NYC tax, 20% tip, 3 ways = $51.55 each, adds up', () => {
  const r = Split.settle([{ id: 'x', cents: 12000, taxTip: true, tipPct: 20, payerId: 'a', among: ['a', 'b', 'c'] }], ['a', 'b', 'c']);
  assert.strictEqual(r.total, 15465);
  assert.deepStrictEqual([r.balances.a, r.balances.b, r.balances.c], [10310, -5155, -5155]);
});
test('allocate: uneven cents always add up to the total', () => {
  for (let sub = 1; sub < 3000; sub += 37) {
    const parts = Split.allocate(sub, { a: 1, b: 1, c: 1 });
    assert.strictEqual(Object.values(parts).reduce((x, y) => x + y, 0), sub, 'subtotal ' + sub);
  }
});
test('Venmo link strips @ and formats amount', () =>
  assert.strictEqual(Split.venmoLink('@alex', 4321, 'x'), 'https://venmo.com/alex?txn=pay&amount=43.21&note=x'));

// --- opening hours ----------------------------------------------------------
const Hours = require('../js/hours.js');
const MON = 1, TUE = 2, WED = 3, THU = 4, FRI = 5, SAT = 6, SUN = 0;
const at = (h, dow, hh, mm = 0) => Hours.isOpenAt(h, dow, hh * 60 + mm);

test('hours: 24/7 is always open', () => {
  assert.strictEqual(at('24/7', SUN, 3), true);
  assert.strictEqual(at('24/7', WED, 23, 59), true);
  assert.strictEqual(Hours.describe('24/7', WED, 600), 'Open 24 hours');
});
test('hours: day ranges and lists', () => {
  const h = 'Mo-Fr 11:00-22:00; Sa,Su 10:00-23:00';
  assert.strictEqual(at(h, TUE, 12), true);
  assert.strictEqual(at(h, MON, 23), false);
  assert.strictEqual(at(h, SAT, 22, 30), true);
  assert.strictEqual(at(h, SAT, 23, 30), false);
  assert.strictEqual(at(h, SUN, 9), false);
});
test('hours: past midnight counts toward the next day (Fri 18:00-02:00)', () => {
  const h = 'Fr 18:00-02:00';
  assert.strictEqual(at(h, FRI, 19), true);
  assert.strictEqual(at(h, SAT, 1), true);
  assert.strictEqual(at(h, SAT, 3), false);
  assert.strictEqual(at(h, SAT, 19), false);
  assert.strictEqual(Hours.describe(h, SAT, 60), 'Open until 2 AM');
});
test('hours: "Su off" closes Sunday only', () => {
  const h = 'Mo-Sa 10:00-20:00; Su off';
  assert.strictEqual(at(h, SUN, 12), false);
  assert.strictEqual(Hours.describe(h, SUN, 12 * 60), 'Closed that day');
  assert.strictEqual(at(h, MON, 12), true);
  assert.strictEqual(at(h, SAT, 12), true);
});
test('hours: wrap-around day range Fr-Mo covers Fri, Sat, Sun, Mon', () => {
  const h = 'Fr-Mo 12:00-14:00';
  for (const d of [FRI, SAT, SUN, MON]) assert.strictEqual(at(h, d, 13), true, 'day ' + d);
  for (const d of [TUE, WED, THU]) assert.strictEqual(at(h, d, 13), false, 'day ' + d);
});
test('hours: several ranges in one day', () => {
  const h = 'Mo-Su 11:30-15:00,17:00-22:00';
  assert.strictEqual(at(h, MON, 14), true);
  assert.strictEqual(at(h, MON, 16), false);
  assert.strictEqual(at(h, MON, 17, 30), true);
  assert.strictEqual(Hours.describe(h, MON, 16 * 60), 'Closed then · opens 5 PM');
});
test('hours: a rule with only times applies to every day; later rules override', () => {
  assert.strictEqual(at('11:00-22:00', WED, 12), true);
  assert.strictEqual(at('11:00-22:00', SUN, 12), true);
  const h = 'Mo-Fr 09:00-17:00; Mo 10:00-12:00';
  assert.strictEqual(at(h, MON, 9, 30), false);
  assert.strictEqual(at(h, MON, 10, 30), true);
  assert.strictEqual(at(h, TUE, 9, 30), true);
});
test('hours: PH and SH rules are ignored', () => {
  const h = 'Mo-Fr 11:00-22:00; PH off; SH 12:00-15:00';
  assert.strictEqual(at(h, TUE, 12), true);
  assert.strictEqual(at(h, TUE, 23), false);
});
test('hours: "off", "closed" and quoted comments', () => {
  assert.strictEqual(at('Mo-Su off', WED, 12), false);
  assert.strictEqual(at('Mo-Sa 11:00-22:00 "kitchen closes 21:30"', WED, 12), true);
});
test('hours: describe reads well for open, closed-then and closed-all-day', () => {
  const h = 'Mo-Fr 11:00-22:00';
  assert.strictEqual(Hours.describe(h, TUE, 20 * 60), 'Open until 10 PM');
  assert.strictEqual(Hours.describe(h, TUE, 10 * 60), 'Closed then · opens 11 AM');
  assert.strictEqual(Hours.describe(h, TUE, 22 * 60 + 30), 'Closed then');  // done for the night, not closed all day
  assert.strictEqual(Hours.describe(h, SAT, 12 * 60), 'Closed that day');
});
test('hours: empty, garbage and unsupported input gives null and never throws', () => {
  for (const bad of ['', '   ', 'sunrise-sunset', 'Mo-Fr', 'Mo-Fr 11am-10pm', 'Xy 10:00-11:00',
    '11:00-22:00 sunrise', 'Mo-Fr 25:00-26:00x', null, undefined, 42, '{"a":1}']) {
    assert.strictEqual(Hours.isOpenAt(bad, TUE, 600), null, JSON.stringify(bad));
    assert.strictEqual(Hours.describe(bad, TUE, 600), null, JSON.stringify(bad));
  }
  assert.strictEqual(Hours.isOpenAt('Mo-Fr 11:00-22:00', 9, 600), null, 'bad day');
  assert.strictEqual(Hours.isOpenAt('Mo-Fr 11:00-22:00', TUE, 5000), null, 'bad minutes');
});

// --- trip ledger settlement ------------------------------------------------------
const M = 'M', D = 'D', A = 'A', L = 'L';
const trip = [
  { id: 'dinner', cents: 18640, payerId: M, among: [M, D, A, L] },
  { id: 'uber', cents: 4800, payerId: D, among: [M, D, A, L] },
  { id: 'drinks', cents: 3600, payerId: A, among: [A, M, L] },
];
test('settle: spec example gives L->M 7060, A->M 3460, D->M 1060', () => {
  const r = Split.settle(trip, [M, D, A, L]);
  const t = r.transfers.map((x) => `${x.from}>${x.to}:${x.cents}`).sort();
  assert.deepStrictEqual(t, ['A>M:3460', 'D>M:1060', 'L>M:7060'], JSON.stringify(r.transfers));
  assert.strictEqual(r.total, 18640 + 4800 + 3600);
  assert.deepStrictEqual(r.balances, { M: 11580, D: -1060, A: -3460, L: -7060 });
});
test('settle: balances sum to exactly zero and transfers clear them', () => {
  const r = Split.settle(trip, [M, D, A, L]);
  assert.strictEqual(Object.values(r.balances).reduce((a, b) => a + b, 0), 0);
  const net = {};
  r.transfers.forEach((x) => { net[x.from] = (net[x.from] || 0) - x.cents; net[x.to] = (net[x.to] || 0) + x.cents; });
  for (const id of [M, D, A, L]) assert.strictEqual(net[id] || 0, r.balances[id], id);
});
test('settle: uneven cents still add up exactly', () => {
  const odd = [{ id: 'x', cents: 1000, payerId: M, among: [M, D, A] }, { id: 'y', cents: 1, payerId: D, among: [M, D, A] }];
  const r = Split.settle(odd, [M, D, A]);
  assert.strictEqual(r.total, 1001);
  assert.strictEqual(Object.values(r.balances).reduce((a, b) => a + b, 0), 0);
  const paid = r.transfers.reduce((a, t) => a + t.cents, 0);
  assert.strictEqual(paid, Object.values(r.balances).filter((v) => v > 0).reduce((a, b) => a + b, 0));
});
test('settle: tax and tip add on top of the entered subtotal', () => {
  const e = { cents: 10000, payerId: M, among: [M, D], taxTip: true, tipPct: 20 };
  assert.strictEqual(Split.expenseTotal(e), 10000 + 888 + 2000);
  const r = Split.settle([e], [M, D]);
  assert.strictEqual(r.total, 12888);
  assert.deepStrictEqual(r.transfers, [{ from: D, to: M, cents: 6444 }]);
});
test('settle: no expenses means nothing owed', () => {
  const r = Split.settle([], [M, D]);
  assert.strictEqual(r.total, 0);
  assert.deepStrictEqual(r.transfers, []);
});

// --- prebuilt places near every stop -----------------------------------------
test('every stop has a places file with sane rows', () => {
  const fs = require('fs');
  let empty = 0;
  for (const st of data.stations) {
    const f = path.join(__dirname, '../data/places', st[0] + '.json');
    assert(fs.existsSync(f), 'missing ' + f);
    const d = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert(Array.isArray(d.p) && d.p.length <= 400, st[0]);
    if (!d.p.length) empty++;
    for (const r of d.p) {
      assert((r.length === 8 || r.length === 12) && r[1] && r[7] <= 600 && /^[ABC]?$/.test(r[4]), JSON.stringify(r));
      if (r.length === 12) assert(r[10] === '' || /^https:\/\//.test(r[10]) || /^img\/p\/[0-9a-f]{16}\.webp$/.test(r[10]), 'photo must be https or img/p/<hex16>.webp: ' + r[10]);
    }
  }
  assert(empty < data.stations.length / 4, empty + ' stops have no places');
});
test('Union Sq has plenty of sit-down places and no chain coffee', () => {
  const d = require('../data/places/635.json');
  assert(d.p.length >= 50, d.p.length);
  assert(!d.p.some((r) => /starbucks|dunkin/i.test(r[1])));
});

// --- food groups -------------------------------------------------------------
test('every cuisine in the places data maps to a food group (or is meant to be "other")', () => {
  const fs = require('fs'), vm = require('vm');
  const ctx = { window: { PintuSubway: {}, URL } }; ctx.window.window = ctx.window;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/places.js'), 'utf8'), ctx.window);
  const P = ctx.window.PintuPlaces;
  const meantOther = new Set(['African', 'Ethiopian', 'Jewish/Kosher', 'Other', 'Fusion']);
  const missing = new Set();
  for (const f of fs.readdirSync(path.join(__dirname, '../data/places'))) {
    for (const r of require('../data/places/' + f).p) if (P.groupOf(r[2]) === 'other' && !meantOther.has(r[2])) missing.add(r[2]);
  }
  assert(!missing.size, 'unmapped: ' + [...missing].join(', '));
  assert.strictEqual(P.groupOf('Korean'), 'korean');
  assert.strictEqual(P.topGroup(P.groupOf('Thai')), 'asian');
  assert.strictEqual(P.groupOf('ramen;japanese'), 'japanese');
  assert.strictEqual(P.groupOf('', 'ice_cream'), 'dessert');
});
test('build_places.py and places.js agree on the food groups', () => {
  const fs = require('fs');
  const py = fs.readFileSync(path.join(__dirname, '../scripts/build_places.py'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../js/places.js'), 'utf8');
  const grab = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
  const names = (block) => (block.match(/["']([A-Z][^"']+)["']/g) || []).map((x) => x.slice(1, -1)).sort();
  assert.deepStrictEqual(names(grab(js, 'var GROUP_CUISINES', '};')), names(grab(py, 'GROUPS = {', '\n}')));
  // ...and put each cuisine in the same group.
  const perGroup = (block, re) => Object.fromEntries([...block.matchAll(re)].map((m) => [m[1], names(m[2])]));
  assert.deepStrictEqual(perGroup(grab(js, 'var GROUP_CUISINES', '};'), /(\w+): \[([^\]]+)\]/g),
    perGroup(grab(py, 'GROUPS = {', '\n}'), /"(\w+)": \[([^\]]+)\]/g));
});
test('build_places.py and places.js agree on the name rules (NAME_RULES / group_of)', () => {
  const fs = require('fs'), vm = require('vm');
  const py = fs.readFileSync(path.join(__dirname, '../scripts/build_places.py'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../js/places.js'), 'utf8');
  const grab = (src, start) => src.slice(src.indexOf(start), src.indexOf(']\n', src.indexOf(start) + start.length));
  const pyRules = [...grab(py, 'NAME_RULES = [').matchAll(/r"([^"]+)", re\.I\), "(\w+)"/g)].map((m) => [m[1], m[2]]);
  const jsRules = [...grab(js, 'var NAME_RULES = [').matchAll(/\[\/(.+?)\/i, '(\w+)'\]/g)].map((m) => [m[1], m[2]]);
  assert(pyRules.length >= 5, 'parsed ' + pyRules.length + ' python rules');
  assert.deepStrictEqual(jsRules, pyRules);
  const ctx = { window: { PintuSubway: {} } }; ctx.window.window = ctx.window;
  vm.runInNewContext(js, ctx.window);
  const P = ctx.window.PintuPlaces;
  // [name, DOHMH cuisine, expected group]
  const samples = [
    ['Tompkins Square Bagels', 'Bakery Products/Desserts', 'cafe'], ['Osteria Figa', 'Seafood', 'pizza'],
    ['Trattoria Trecolori', 'Italian', 'pizza'], ["Joe's Pizzeria", 'American', 'pizza'],
    ['Sushi Nakazawa', 'Seafood', 'japanese'], ['Ippudo Ramen', 'Asian/Asian Fusion', 'japanese'],
    ['Taqueria Ramirez', 'American', 'latin'], ['Nom Wah Dim Sum', 'Bakery Products/Desserts', 'chinese'],
    ['Russ & Daughters', 'Jewish/Kosher', 'other'], ['Bagelsmith', 'Bagels/Pretzels', 'cafe'],
    ['Katz Deli', 'Sandwiches', 'american'], ['Magnolia Bakery', 'Bakery Products/Desserts', 'dessert'],
    ['Le Bernardin', 'Seafood', 'seafood'], ['Sushiya', 'Japanese', 'japanese'],
  ];
  for (const [n, c, g] of samples) assert.strictEqual(P.groupOf(c, '', n), g, n);
  // Run Python's group_of on the same samples when python3 is on this machine (it is in CI).
  let out = null;
  try {
    const src = 'import importlib.util,json,sys\n' +
      's=importlib.util.spec_from_file_location("bp",sys.argv[1]);m=importlib.util.module_from_spec(s);s.loader.exec_module(m)\n' +
      'print(json.dumps([m.group_of(c,n) for n,c in json.loads(sys.argv[2])]))';
    out = require('child_process').execFileSync('python3', ['-c', src, path.join(__dirname, '../scripts/build_places.py'),
      JSON.stringify(samples.map((x) => [x[0], x[1]]))], { encoding: 'utf8', env: Object.assign({}, process.env, { PYTHONDONTWRITEBYTECODE: '1' }) });
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (out) assert.deepStrictEqual(JSON.parse(out), samples.map((x) => x[2]));
});

test('night-out files, when built, have sane rows', () => {
  const fs = require('fs'), dir = path.join(__dirname, '../data/fun');
  if (!fs.existsSync(dir)) return;
  const types = new Set(['Bar', 'Karaoke', 'Bowling', 'Billiards', 'Arcade', 'Escape room', 'Mini golf', 'Comedy', 'Live music', 'Cinema', 'Club']);
  for (const f of fs.readdirSync(dir)) {
    for (const r of require(path.join(dir, f)).p) {
      assert(r.length === 12 && r[1] && types.has(r[2]) && r[7] <= 800, JSON.stringify(r));
      assert(r[10] === '' || /^https:\/\//.test(r[10]) || /^img\/p\/[0-9a-f]{16}\.webp$/.test(r[10]), 'photo: ' + r[10]);
    }
  }
});

test('no gambling-spam photo or website in places / night-out data', () => {
  // Same idea as SPAM_URL in scripts/build_extras.py. Bare "casino" / "toto"
  // are allowed: real places are named Casino, Bar Toto, Zio Toto, Totonno's.
  const spam = /(gacor|togel|kratonbet|maxwin|sbobet|situs|judi(?:online|bola|slot)?(?![a-z])|(?<![a-z])slot|slot\d|online-?casinos?|casino-?online|toto(?:macau|4d|bet|slot|gelap|\d)|bet365|bet(?:88|77|99|303)|(?:1x|kraton|mami|bola|hoki|sultan|gacor|qq)bet|(?<![a-z0-9])[a-z]{0,12}qq[a-z]{0,12}(?![a-z0-9])|mahjong-?ways|rtp-?(?:live|slot))/i;
  const fs = require('fs'), bad = new Set();
  for (const sub of ['places', 'fun']) {
    const dir = path.join(__dirname, '../data', sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) {
      for (const u of [r[9], r[10], r[11]]) {
        if (!u) continue;
        let s = u; try { s = decodeURIComponent(u); } catch (e) { /* keep raw */ }
        if (spam.test(s.replace(/_/g, '-'))) bad.add(r[1] + ': ' + u);
      }
    }
  }
  assert(!bad.size, [...bad].slice(0, 5).join('\n     '));
});
test('no staff-only kitchens (dining halls, banquet kitchens) in places data', () => {
  const fs = require('fs'), dir = path.join(__dirname, '../data/places'), bad = new Set();
  const np = /\b(dining hall|residence hall|banquet kitchen|faculty (kitchen|club)|dorm|student center|s(enio)?r\.? living)\b|(?<!the )\bcommissary\b/i;
  for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) if (np.test(r[1])) bad.add(r[1]);
  assert(!bad.size, [...bad].join(', '));
});
test('no slash-joined multi-venue names in places data (clean_name in build_places.py)', () => {
  // "Seahorse / Living Room / Devocion / Guardian Rooftop" -> "Seahorse".
  // "83 1/2", "Sunswick 35/35" and "Burger w/ Fries" are single names.
  const fs = require('fs'), dir = path.join(__dirname, '../data/places'), bad = new Set();
  const joined = (n) => / \/ | \| /.test(n) || /[^\s\d(]\/(?!\d)/.test(n.replace(/\([^)]*\)/g, '').replace(/\bw\//gi, ''));
  for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) {
    if (joined(r[1]) || /,?\s(llc|inc|corp)\.?$/i.test(r[1])) bad.add(r[1]);
  }
  assert(!bad.size, [...bad].slice(0, 10).join(' | '));
  assert(joined('Seahorse / Living Room') && joined("Auntie Anne's/cinnabon") && !joined('83 1/2') && !joined('Sunswick 35/35'));
});

test('places data still carries hours/photos/booking fields (build_extras ran)', () => {
  const fs = require('fs'), dir = path.join(__dirname, '../data/places');
  let rows = 0, full = 0;
  for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) { rows++; if (r.length === 12) full++; }
  assert(full / rows > 0.9, full + '/' + rows + ' rows have the extra fields');
});
test('data/meta.json has the footer date and counts (build_meta ran)', () => {
  const m = require('../data/meta.json');
  assert(/^\d{4}-\d{2}-\d{2}$/.test(m.updated), 'updated: ' + m.updated);
  assert(m.places > 4000 && m.fun > 0 && m.photos > 0, JSON.stringify(m));
});

// --- ledger fixes: removed people, strict money parsing ------------------------
test('settle: ids not in the people list are ignored and flagged, never "Someone"', () => {
  const exps = [
    { id: 'gone-payer', cents: 9000, payerId: 'z', among: ['a', 'b', 'z'] },
    { id: 'gone-sharer', cents: 9000, payerId: 'a', among: ['a', 'b', 'z'] },
    { id: 'fine', cents: 3000, payerId: 'b', among: ['a', 'b'] },
  ];
  const r = Split.settle(exps, ['a', 'b']);
  assert.deepStrictEqual(r.orphaned, ['gone-payer', 'gone-sharer']);
  assert.deepStrictEqual(Object.keys(r.balances).sort(), ['a', 'b']);
  r.transfers.forEach((t) => assert(['a', 'b'].includes(t.from) && ['a', 'b'].includes(t.to)));
  assert.strictEqual(Object.values(r.balances).reduce((x, y) => x + y, 0), 0);
  // gone-sharer is split a/b only (4500 each); fine is 1500 each. a: +9000-4500-1500.
  assert.deepStrictEqual([r.balances.a, r.balances.b], [3000, -3000]);
  assert.strictEqual(r.total, 12000);
});
test('settle: nothing orphaned when everyone is still on the trip', () =>
  assert.deepStrictEqual(Split.settle([{ id: 'e', cents: 900, payerId: 'a', among: ['a', 'b', 'c'] }], ['a', 'b', 'c']).orphaned, []));
test('parseMoney: dollars and cents without floating point', () => {
  assert.strictEqual(Split.parseMoney('90'), 9000);
  assert.strictEqual(Split.parseMoney('$1,234.5'), 123450);
  assert.strictEqual(Split.parseMoney(' 0.07 '), 7);
  assert.strictEqual(Split.parseMoney('19.99'), 1999);
  assert.strictEqual(Split.parseMoney('4.35'), 435);   // 4.35 * 100 = 434.99999 in floats
  assert.strictEqual(Split.parseMoney('10.'), 1000);
});
test('parseMoney: rejects negatives, exponents, extra decimals and junk', () => {
  for (const bad of ['1e3', '-5', '-0.50', '12.345', '1.2.3', 'abc', '', '.', '$.', '.123', '5$x', 'Infinity', null, undefined])
    assert.strictEqual(Split.parseMoney(bad), null, String(bad));
});
test('parseMoney: a leading decimal point is cents', () => {
  assert.strictEqual(Split.parseMoney('.50'), 50);
  assert.strictEqual(Split.parseMoney('.5'), 50);
  assert.strictEqual(Split.parseMoney('$.07'), 7);
});
test('parseTipPct: 0-100, blank and junk are null', () => {
  assert.strictEqual(Split.parseTipPct('18'), 18);
  assert.strictEqual(Split.parseTipPct('18.5%'), 18.5);
  assert.strictEqual(Split.parseTipPct(' 0 '), 0);
  assert.strictEqual(Split.parseTipPct('100'), 100);
  for (const bad of ['', ' ', null, 'abc', '-5', '101', '1e2', '20x', '.', '1.2.3'])
    assert.strictEqual(Split.parseTipPct(bad), null, bad);
});

// --- station search ------------------------------------------------------------
test('searchStations: same-named stops differ by lines and borough', () => {
  const hits = sw.searchStations('72 St', 4).filter((h) => h.name === '72 St');
  assert.strictEqual(hits.length, 3, JSON.stringify(hits.map((h) => h.name)));
  const keys = hits.map((h) => h.routes.map((r) => r.label).join(' ') + ' ' + h.borough);
  assert.strictEqual(new Set(keys).size, 3, keys.join(' / '));
  assert(hits.every((h) => h.borough === 'Manhattan'), keys.join(' / '));
});
test('station boroughs: known stops land on the right side', () => {
  const b = (q) => sw.stations[station(q)].borough;
  assert.strictEqual(b('Astoria-Ditmars Blvd'), 'Queens');
  assert.strictEqual(b('Bedford Av'), 'Brooklyn');
  assert.strictEqual(b('161 St-Yankee Stadium'), 'Bronx');
  assert.strictEqual(b('St George'), 'Staten Island');
  assert.strictEqual(b('Roosevelt Island'), 'Manhattan');
  assert.strictEqual(b('Seneca Av'), 'Queens');
});

// --- chains go to the back of the deck ---------------------------------------
const placesJs = () => {
  const fs = require('fs'), vm = require('vm');
  const ctx = { window: { PintuSubway: {}, URL } }; ctx.window.window = ctx.window;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/places.js'), 'utf8'), ctx.window);
  return ctx.window.PintuPlaces;
};
test('data/chains.json lists the big chains and not one-off places', () => {
  const chains = require('../data/chains.json');
  assert(Array.isArray(chains) && chains.length > 20 && chains.length < 400, String(chains.length));
  assert.deepStrictEqual(chains, [...chains].sort());
  for (const c of ['chipotle mexican grill', 'kennedy fried chicken', 'sweetgreen', 'shake shack']) assert(chains.includes(c), c);
  for (const c of ['tijuana nites', 'claudys kitchen', 'katzs delicatessen', 'peter luger steak house']) assert(!chains.includes(c), c);
});
test('chainKey matches build_places.py chain_key (every chain name occurs in the data)', () => {
  const P = placesJs(), fs = require('fs'), dir = path.join(__dirname, '../data/places'), keys = new Set();
  for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) keys.add(P.chainKey(r[1]));
  const missing = require('../data/chains.json').filter((c) => !keys.has(c));
  assert(!missing.length, missing.join(', '));
  assert.strictEqual(P.chainKey('CHIPOTLE MEXICAN GRILL #2134'), 'chipotle mexican grill');
  assert.strictEqual(P.chainKey("Joe's Pizza 3"), 'joes pizza');
  assert.strictEqual(P.chainKey('7th Street Burger'), '7th street burger');
});
test('orderVenues: photo, hours, rest, then chains; distance order kept', () => {
  const P = placesJs();
  const v = (name, extra) => Object.assign({ name, kind: 'restaurant', image: '', hours: '' }, extra);
  const list = [
    v('Chipotle Mexican Grill #12', { image: 'https://x/a.jpg' }),
    v('Tiny Trattoria'),
    v('Shake Shack', { hours: 'Mo-Su 11:00-22:00' }),
    v('Hours Place', { hours: 'Mo-Su 11:00-22:00' }),
    v('Photo Place', { image: 'https://x/b.jpg' }),
    v('Other Place'),
  ];
  const out = P.orderVenues(list, new Set(['chipotle mexican grill', 'shake shack']));
  assert.deepStrictEqual(out.map((x) => x.name),
    ['Photo Place', 'Hours Place', 'Tiny Trattoria', 'Other Place', 'Chipotle Mexican Grill #12', 'Shake Shack']);
  assert.deepStrictEqual(out.map((x) => x.chain), [false, false, false, false, true, true]);
  assert.strictEqual(P.orderVenues(list, null).length, 6, 'no chain list keeps every place');
});

test('notSwipedText: You vs a name, singular vs plural', () => {
  const Plan = require('../js/plan.js');
  assert.strictEqual(Plan.notSwipedText([{ name: 'Cai', you: true }]), "You haven't swiped yet");
  assert.strictEqual(Plan.notSwipedText([{ name: 'You', you: false }]), "You haven't swiped yet");
  assert.strictEqual(Plan.notSwipedText([{ name: 'Dee' }]), "Dee hasn't swiped yet");
  assert.strictEqual(Plan.notSwipedText([{ name: 'Dee' }, { name: 'Eve' }]), "Dee and Eve haven't swiped yet");
  assert.strictEqual(Plan.notSwipedText([{ name: 'A', you: true }, { name: 'Eve' }]), "You and Eve haven't swiped yet");
  assert.strictEqual(Plan.notSwipedText([{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }]), "A, B and 2 more haven't swiped yet");
  assert.strictEqual(Plan.notSwipedText([]), '');
  assert.strictEqual(Plan.swipedCountText(2, 4), '2 of 4 have swiped');
  assert.strictEqual(Plan.swipedCountText(1, 3), '1 of 3 has swiped');
  assert.strictEqual(Plan.swipedCountText(0, 3), '');
});
test('cuisineLabel gives friendly names for DOHMH categories', () => {
  const P = placesJs();
  assert.strictEqual(P.cuisineLabel('Soups/Salads/Sandwiches'), 'Sandwiches & salads');
  assert.strictEqual(P.cuisineLabel('Bakery Products/Desserts'), 'Bakery');
  assert.strictEqual(P.cuisineLabel('Coffee/Tea'), 'Coffee');
  assert.strictEqual(P.cuisineLabel('Juice, Smoothies, Fruit Salads'), 'Juice & smoothies');
  assert.strictEqual(P.cuisineLabel('Hamburgers'), 'Burgers');
  assert.strictEqual(P.cuisineLabel('Thai'), 'Thai');
  assert.strictEqual(P.cuisineLabel(''), '');
  const fs = require('fs'), dir = path.join(__dirname, '../data/places');
  for (const f of fs.readdirSync(dir)) for (const r of require(path.join(dir, f)).p) {
    const l = P.cuisineLabel(r[2]);
    assert(l && !l.includes("/") && (l === "BBQ" || l !== l.toUpperCase()), r[2] + " -> " + l);
  }
});
test('isBookingUrl only accepts real booking providers', () => {
  const P = placesJs();
  for (const u of ['https://resy.com/cities/ny/x', 'https://www.opentable.com/r/x', 'https://www.exploretock.com/x', 'https://www.tock.com/x',
    'https://www.sevenrooms.com/reservations/x', 'https://www.yelp.com/reservations/x']) assert(P.isBookingUrl(u), u);
  for (const u of ['https://joespizza.com', 'https://www.yelp.com/biz/x', 'https://notresy.com/', 'https://resy.com.evil.io/', 'nonsense', ''])
    assert(!P.isBookingUrl(u), u);
});
test('dedupeVenues: same venue in food and Night out shows once', () => {
  const P = placesJs();
  const food = { id: 'n1', name: 'Flight Club', kind: 'restaurant', lat: 40.7350, lon: -73.9900, image: '', hours: '', group: 'american' };
  const fun = { id: 'f1', name: 'Flight Club Darts', kind: 'fun', lat: 40.7351, lon: -73.9901, image: '', hours: 'Mo-Su 12:00-23:00', group: 'bar' };
  const far = { id: 'f2', name: 'Flight Club Darts', kind: 'fun', lat: 40.7450, lon: -73.9900, image: '', hours: '', group: 'bar' };
  const other = { id: 'n2', name: 'Flight Deck Cafe', kind: 'restaurant', lat: 40.7350, lon: -73.9900, image: '', hours: '', group: 'cafe' };
  const out = P.dedupeVenues([food, other, fun, far]);
  assert.deepStrictEqual(Array.from(out.map((v) => v.id)), ['f1', 'n2', 'f2']);
  assert.strictEqual(P.dedupeVenues([food, Object.assign({}, food, { id: 'n9' })]).length, 1);
});
test('retail names are kept out of Café & Dessert only', () => {
  const P = placesJs();
  assert(P.isRetail({ name: 'Nespresso Boutique', group: 'cafe' }));
  assert(P.isRetail({ name: 'Barnes & Noble Cafe', group: 'cafe' }));
  assert(P.isRetail({ name: 'Starbucks', group: 'dessert' }));
  assert(!P.isRetail({ name: 'Starbucks Thai Kitchen', group: 'asian' }));
  assert(!P.isRetail({ name: 'Cafe Reggio', group: 'cafe' }));
});

// --- ledger v2 summary helpers ---------------------------------------------------
test('ledger v2: balances of the trip fixture sum to 0 and each chip reads right', () => {
  const r = Split.settle(trip, [M, D, A, L]);
  assert.strictEqual(Object.values(r.balances).reduce((a, b) => a + b, 0), 0);
  assert.strictEqual(Split.signedMoney(r.balances[M]), '+$115.80');
  assert.strictEqual(Split.signedMoney(r.balances[D]), '\u2212$10.60');
  assert.strictEqual(Split.signedMoney(0), '$0.00');
});
test('ledger v2: your line in the summary', () => {
  assert.deepStrictEqual(Split.youLine(1379), { tone: 'in', text: "You're owed $13.79" });
  assert.deepStrictEqual(Split.youLine(-4137), { tone: 'out', text: 'You owe $41.37' });
  assert.deepStrictEqual(Split.youLine(0), { tone: 'even', text: "You're all square" });
  assert.strictEqual(Split.youLine(null), null, 'no claimed person on this device');
});

// --- ledger origin and merge ----------------------------------------------------
test('originOf: ledger kind and legacy rooms', () => {
  assert.strictEqual(Split.originOf(null), null);
  assert.strictEqual(Split.originOf({ bill: null }), null);
  assert.strictEqual(Split.originOf({ bill: { kind: 'split' } }), null);
  assert.strictEqual(Split.originOf({ bill: { kind: 'ledger', origin: 'ledger' }, meet: { station: 'x' } }), 'ledger');
  assert.strictEqual(Split.originOf({ bill: { kind: 'ledger', origin: 'meetup' } }), 'meetup');
  assert.strictEqual(Split.originOf({ bill: { kind: 'ledger' }, meet: { station: 'x' } }), 'meetup', 'legacy with a meet');
  assert.strictEqual(Split.originOf({ bill: { kind: 'ledger' }, meet: null }), 'ledger', 'legacy without a meet');
});
test('mergeLedger keeps the other person\'s new expense and paid tick', () => {
  const a = { id: 'a', cents: 100 }, b = { id: 'b', cents: 200 }, c = { id: 'c', cents: 300 };
  const base = { expenses: [a], paid: {} };
  const local = { expenses: [a, b], paid: {} };                       // I add b
  const server = { expenses: [a, c], paid: { 'x>y': true } };         // someone added c and ticked x>y
  const m = Split.mergeLedger(base, local, server);
  assert.deepStrictEqual(m.expenses.map((e) => e.id), ['a', 'c', 'b']);
  assert.deepStrictEqual(m.paid, { 'x>y': true });
});
test('mergeLedger: my delete and untick win; others\' deletes and edits survive', () => {
  const a = { id: 'a', cents: 100 }, b = { id: 'b', cents: 200 }, c = { id: 'c', cents: 300 };
  const base = { expenses: [a, b, c], paid: { 'p>q': true, 'r>s': true } };
  const local = { expenses: [b, c], paid: { 'r>s': true } };             // I delete a, untick p>q
  const server = { expenses: [a, { id: 'b', cents: 250 }], paid: { 'p>q': true, 'r>s': true, 't>u': true } }; // c deleted, b edited
  const m = Split.mergeLedger(base, local, server);
  assert.deepStrictEqual(m.expenses, [{ id: 'b', cents: 250 }]);
  assert.deepStrictEqual(m.paid, { 'r>s': true, 't>u': true });
  // My edit beats the server's copy; server read failed -> write what I have.
  const mine = Split.mergeLedger(base, { expenses: [a, { id: 'b', cents: 999 }, c], paid: base.paid }, server);
  assert.strictEqual(mine.expenses.find((e) => e.id === 'b').cents, 999);
  assert.deepStrictEqual(Split.mergeLedger(base, local, null), { expenses: [b, c], paid: { 'r>s': true } });
});

// --- store (local mode) and backups -------------------------------------------
// Objects made inside the vm context have that context's prototypes; compare them as plain JSON.
const same = (actual, expected, msg) => assert.deepStrictEqual(JSON.parse(JSON.stringify(actual)), expected, msg);
function storeJs() {
  const fs = require('fs'), vm = require('vm');
  const mem = {};
  const win = {
    localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
    crypto: require('crypto').webcrypto,
    addEventListener() {}, removeEventListener() {},
  };
  win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), win);
  return { S: win.PintuStore, mem };
}
const asyncTests = [];
function testAsync(name, fn) { asyncTests.push([name, fn]); }

testAsync('LocalStore: create, load, addPerson, vote, updateRoom round-trip', async () => {
  const { S, mem } = storeJs();
  const st = S.createStore({});
  assert.strictEqual(st.mode, 'local');
  const code = await st.createRoom('Ana’s meetup');
  assert(/^[A-Z0-9]{9}$/.test(code), code);
  let d = await st.load(code);
  assert.strictEqual(d.room.name, 'Ana’s meetup');
  same([d.people.length, d.votes.length], [0, 0]);
  assert.strictEqual(await st.load('ZZZZZZ'), null, 'unknown room loads as null');
  const ana = await st.addPerson(code, { name: 'Ana', origin: { station: 'x' } });
  const bo = await st.addPerson(code, { name: 'Bo' });
  await st.updatePerson(bo.id, { venmo: 'bo-v' });
  await st.vote(code, ana.id, { id: 'v1', name: 'Pizza' }, 1);
  await st.vote(code, ana.id, { id: 'v1', name: 'Pizza' }, -1);   // same venue: replaced, not added
  await st.vote(code, bo.id, { id: 'v1', name: 'Pizza' }, 1);
  await st.updateRoom(code, { meet: { station: 's1' }, bill: { kind: 'ledger', expenses: [] } });
  d = await st.load(code);
  same(d.people.map((p) => p.name), ['Ana', 'Bo']);
  assert.strictEqual(d.people[1].venmo, 'bo-v');
  same(d.votes.map((v) => [v.person_id === ana.id, v.vote]), [[true, -1], [false, 1]]);
  same(d.room.meet, { station: 's1' });
  assert.strictEqual(d.room.bill.kind, 'ledger');
  // Persisted in localStorage, and load() hands back a copy.
  d.room.name = 'mutated';
  assert.strictEqual((await st.load(code)).room.name, 'Ana’s meetup');
  assert(JSON.parse(mem.pintu_nyc_rooms_v1)[code]);
  // Removing a person drops their votes; a missing room throws.
  await st.removePerson(ana.id);
  d = await st.load(code);
  same([d.people.length, d.votes.length], [1, 1]);
  await assert.rejects(st.addPerson('ZZZZZZ', { name: 'X' }), /Room not found/);
});
testAsync('LocalStore.subscribe fires on changes to that room only, until unsubscribed', async () => {
  const { S } = storeJs();
  const st = S.createStore(null);
  const a = await st.createRoom('A'), b = await st.createRoom('B');
  let n = 0;
  const off = st.subscribe(a, () => n++);
  await st.addPerson(a, { name: 'x' });
  await st.addPerson(b, { name: 'y' });
  assert.strictEqual(n, 1);
  off();
  await st.addPerson(a, { name: 'z' });
  assert.strictEqual(n, 1);
});
test('parseBackup: v1 array and v2 object, merging by lastOpened', () => {
  const { S } = storeJs();
  const cur = [{ code: 'AAAAAA', name: 'Old', kind: 'meetup', lastOpened: 5 }];
  const v1 = S.parseBackup([{ code: 'AAAAAA', name: 'Newer', kind: 'ledger', lastOpened: 9 },
    { code: 'BBBBBB', name: 'B', lastOpened: 1 }, { code: 'bad', name: 'x' }, null], cur);
  assert.strictEqual(v1.added, 1);
  same(v1.trips.map((t) => [t.code, t.name, t.kind]), [['AAAAAA', 'Newer', 'ledger'], ['BBBBBB', 'B', 'meetup']]);
  same(v1.me, {});
  assert.strictEqual(v1.name, null);
  const v2 = S.parseBackup({ app: 'pintu-nyc', version: 2, trips: [{ code: 'AAAAAA', name: 'Stale', lastOpened: 1 }],
    me: { AAAAAA: 'id-a', CCCCCC: 'id-c', bad: 'x', DDDDDD: 42 }, name: '  Ana  ' }, cur, (code) => code === 'CCCCCC');
  assert.strictEqual(v2.added, 0);
  assert.strictEqual(v2.trips[0].name, 'Old', 'an older copy does not overwrite');
  same(v2.me, { AAAAAA: 'id-a' }, 'known rooms and junk ids skipped');
  assert.strictEqual(v2.name, 'Ana');
  for (const junk of [null, 42, {}, { trips: 'x' }, 'text']) assert.throws(() => S.parseBackup(junk, []), /not an OurStop backup/);
});

// --- api/photo.js guards -------------------------------------------------------
test('photo API: allowed hosts (built-in + PHOTO_ALLOWED_HOSTS) and per-IP limit', () => {
  const T = require('../api/photo.js')._test;
  assert(T.hostAllowed('pintu-nyc.vercel.app') && T.hostAllowed('localhost:8133'));
  assert(!T.hostAllowed('evil.example') && !T.hostAllowed(''));
  process.env.PHOTO_ALLOWED_HOSTS = 'pintu.nyc, WWW.Pintu.nyc';
  assert(T.hostAllowed('pintu.nyc') && T.hostAllowed('www.pintu.nyc') && !T.hostAllowed('x.pintu.nyc'));
  delete process.env.PHOTO_ALLOWED_HOSTS;
  T.hits.clear();
  const t0 = 1e12;
  for (let i = 0; i < T.RATE_MAX; i++) assert(!T.rateLimited('1.2.3.4', t0 + i));
  assert(T.rateLimited('1.2.3.4', t0 + 100), 'over the limit');
  assert(!T.rateLimited('5.6.7.8', t0 + 100), 'other IPs unaffected');
  assert(!T.rateLimited('1.2.3.4', t0 + 10 * 60 * 1000 + 1), 'window resets');
});

// --- group decision (js/plan.js) ---------------------------------------------
const Plan = require('../js/plan.js');
const tallyOf = (votes) => {
  const t = {};
  for (const v of votes) {
    const e = t[v.venue_id] || (t[v.venue_id] = { id: v.venue_id, venue: { name: v.venue_id }, yes: [], no: [] });
    (v.vote > 0 ? e.yes : e.no).push(v.person_id);
  }
  return t;
};
test('match counts only people who have voted', () => {
  const votes = [{ person_id: 'a', venue_id: 'x', vote: 1 }, { person_id: 'b', venue_id: 'x', vote: 1 },
    { person_id: 'b', venue_id: 'y', vote: 1 }];
  const voters = Plan.voters(votes, ['a', 'b', 'c']);
  assert.deepStrictEqual(voters, ['a', 'b']);
  assert.deepStrictEqual(Plan.matches(tallyOf(votes), voters).map((m) => m.id), ['x']);
});
test('no match with a single voter, or when a voter passed', () => {
  const one = [{ person_id: 'a', venue_id: 'x', vote: 1 }];
  assert.strictEqual(Plan.matches(tallyOf(one), Plan.voters(one, ['a', 'b'])).length, 0);
  const pass = one.concat([{ person_id: 'b', venue_id: 'x', vote: -1 }]);
  assert.strictEqual(Plan.matches(tallyOf(pass), Plan.voters(pass, ['a', 'b'])).length, 0);
});
test('a new voter who passes breaks an unlocked match', () => {
  const votes = [{ person_id: 'a', venue_id: 'x', vote: 1 }, { person_id: 'b', venue_id: 'x', vote: 1 },
    { person_id: 'c', venue_id: 'z', vote: -1 }];
  assert.strictEqual(Plan.matches(tallyOf(votes), Plan.voters(votes, ['a', 'b', 'c'])).length, 0);
});
test('progress: done, in progress, none', () => {
  const votes = [{ person_id: 'a', venue_id: 'x' }, { person_id: 'a', venue_id: 'y' }, { person_id: 'b', venue_id: 'x' },
    { person_id: 'b', venue_id: 'old' }];
  const p = Plan.progress(['a', 'b', 'c'], votes, ['x', 'y']);
  assert.deepStrictEqual(p.a, { n: 2, N: 2, state: 'done' });
  assert.deepStrictEqual(p.b, { n: 1, N: 2, state: 'progress' });
  assert.deepStrictEqual(p.c, { n: 0, N: 2, state: 'none' });
  assert.strictEqual(Plan.progress(['a'], votes, null).a.state, 'progress');
});
test('seedSeen: first open marks current matches + plan as seen; an existing list is kept', () => {
  assert.deepStrictEqual(Plan.seedSeen(null, ['x', 'y'], 'z'), ['x', 'y', 'z']);
  assert.deepStrictEqual(Plan.seedSeen(undefined, ['x'], 'x'), ['x'], 'no duplicates');
  assert.deepStrictEqual(Plan.seedSeen(null, [], null), [], 'new room: empty list so later matches celebrate');
  assert.strictEqual(Plan.seedSeen('[]', ['x'], 'z'), null, 'a list already exists (even empty): leave it');
  assert.strictEqual(Plan.seedSeen('["x"]', ['x', 'y'], null), null);
});
test('planFrom keeps it small; shareText reads like a message', () => {
  const p = Plan.planFrom({ id: 'osm1', name: 'Seahorse', address: '201 Park Ave S', lat: 40.7, lon: -73.9,
    website: 'https://x.example', hours: 'Mo-Su 11:00-22:00', image: 'https://x/a.jpg' }, 'me', '2026-01-01T00:00:00Z');
  assert.deepStrictEqual(Object.keys(p).sort(), ['address', 'at', 'lat', 'lockedAt', 'lockedBy', 'lon', 'name', 'venueId', 'website']);
  assert.strictEqual(Plan.shareText(p, { lead: 'Tonight', time: '8 PM' }, '14 St-Union Sq', 'https://p/#/r/ABC'),
    'Tonight: Seahorse, 201 Park Ave S, 8 PM. Closest stop 14 St-Union Sq. Plan: https://p/#/r/ABC');
  assert.strictEqual(Plan.shareText(p, { lead: 'Tonight', time: '7:30 PM', timed: true }, '14 St-Union Sq', 'https://p/#/r/ABC'),
    'Tonight 7:30 PM: Seahorse, 201 Park Ave S. Closest stop 14 St-Union Sq. Plan: https://p/#/r/ABC');
  assert.strictEqual(Plan.planFrom({ id: 'x', name: 'Y' }, 'me').at, undefined, 'no meeting time when none chosen');
});
test('RSVP: summary counts "in" and says "k of N in" once anyone answered; tapping again clears', () => {
  const people = [{ id: 'a', rsvp: 'in' }, { id: 'b', rsvp: 'maybe' }, { id: 'c', rsvp: 'out' }, { id: 'd' }];
  assert.deepStrictEqual(Plan.rsvpSummary(people), { k: 1, n: 4, answered: 3, text: '1 of 4 in' });
  assert.strictEqual(Plan.rsvpSummary([{ id: 'a' }, { id: 'b', rsvp: null }]).text, null, 'nobody answered: no line');
  assert.strictEqual(Plan.rsvpSummary([{ rsvp: 'out' }, { rsvp: 'in' }, { rsvp: 'in' }]).text, '2 of 3 in');
  assert.strictEqual(Plan.rsvpSummary([{ rsvp: 'weird' }]).answered, 0, 'unknown values are not answers');
  assert.strictEqual(Plan.rsvpToggle(null, 'in'), 'in');
  assert.strictEqual(Plan.rsvpToggle('in', 'in'), null, 'the same answer again clears it');
  assert.strictEqual(Plan.rsvpToggle('in', 'out'), 'out');
  assert.strictEqual(Plan.rsvpToggle(null, 'bogus'), null);
});
test('RSVP: share text adds "(k of N in)" only through the optional argument', () => {
  const p = { name: 'Seahorse', address: '201 Park Ave S' };
  assert.strictEqual(Plan.shareText(p, { lead: 'Tonight', time: '8 PM' }, '14 St-Union Sq', 'https://p/#/r/ABC'),
    'Tonight: Seahorse, 201 Park Ave S, 8 PM. Closest stop 14 St-Union Sq. Plan: https://p/#/r/ABC');
  assert.strictEqual(Plan.shareText(p, { lead: 'Tonight', time: '8 PM' }, '14 St-Union Sq', 'https://p/#/r/ABC', '3 of 4 in'),
    'Tonight: Seahorse (3 of 4 in), 201 Park Ave S, 8 PM. Closest stop 14 St-Union Sq. Plan: https://p/#/r/ABC');
});
test('Meet again: last plan label reads "Last: place · stop"', () => {
  assert.strictEqual(Split.lastPlanLabel({ place: 'Kazunori', stop: '28 St' }), 'Last: Kazunori \u00b7 28 St');
  assert.strictEqual(Split.lastPlanLabel({ place: 'Kazunori', stop: null }), 'Last: Kazunori');
  assert.strictEqual(Split.lastPlanLabel(null), null, 'no plan yet: no line');
});
test('meeting time: old plans (lock time in at, no lockedAt) have none', () => {
  assert.strictEqual(Plan.meetingAt({ venueId: 'x', at: '2026-01-01T00:00:00Z' }), null);
  assert.strictEqual(Plan.meetingAt(Plan.planFrom({ id: 'x', name: 'Y' }, 'me', '2026-12-14T19:00:00-05:00')), '2026-12-14T19:00:00-05:00');
  assert.strictEqual(Plan.meetWhen({ venueId: 'x', at: '2026-01-01T00:00:00Z' }), null);
});
test('meetingIso: New York wall-clock with the offset in force then', () => {
  assert.strictEqual(Plan.meetingIso('2026-12-14', '19:00'), '2026-12-14T19:00:00-05:00');
  assert.strictEqual(Plan.meetingIso('2026-07-01', '19:00'), '2026-07-01T19:00:00-04:00');
});
test('timeChips: next half hour at least 30 minutes away; other days 6 to 7:30 PM', () => {
  assert.deepStrictEqual(Plan.timeChips(true, 18 * 60 + 10), ['19:00', '19:30', '20:00', '20:30']);
  assert.deepStrictEqual(Plan.timeChips(true, 18 * 60 + 40), ['19:30', '20:00', '20:30', '21:00']);
  assert.deepStrictEqual(Plan.timeChips(false, 0), ['18:00', '18:30', '19:00', '19:30']);
});
test('meetWhen and dayLabel read the New York day', () => {
  const plan = { name: 'K', at: '2026-12-14T19:00:00-05:00', lockedAt: '2026-12-13T10:00:00Z' };
  const now = Date.UTC(2026, 11, 13, 12);   // Sun 7 AM in New York
  assert.deepStrictEqual(Plan.meetWhen(plan, now), { lead: 'Tomorrow', time: '7:00 PM', head: 'Tomorrow · 7:00 PM', eyebrow: 'Plan for Mon' });
  // Same New York day, before 5 PM: "Today"
  const afternoon = { name: 'K', at: '2026-12-13T14:00:00-05:00', lockedAt: 'x' };
  assert.strictEqual(Plan.meetWhen(afternoon, now).head, 'Today · 2:00 PM');
  assert.strictEqual(Plan.meetWhen({ name: 'K', at: '2026-12-13T23:30:00-05:00', lockedAt: 'x' }, now).head, 'Tonight · 11:30 PM');
  assert.strictEqual(Plan.dayLabel('2026-12-15', '2026-12-13'), 'Tue, Dec 15');
  assert.strictEqual(Plan.meetWhen({ name: 'K', at: '2026-12-19T19:00:00-05:00', lockedAt: 'x' }, now).lead, 'Sat, Dec 19');
});
test('icsFor: one event with a known start, escaping, folding and an alarm', () => {
  const plan = { name: 'Kazunori', address: '15 West 28 Street', at: '2026-12-14T19:00:00-05:00' };
  const now = Date.UTC(2026, 11, 13, 12);
  const ics = Plan.icsFor(plan, { code: 'ABC234', stop: 'a,b;c', link: 'https://x.example/r/ABC234', now });
  assert(ics.includes('BEGIN:VEVENT') && ics.includes('BEGIN:VALARM') && ics.includes('TRIGGER:-PT1H'));
  assert(ics.includes('DTSTART:20261215T000000Z'), 'DTSTART is 7 PM New York as UTC');
  assert(ics.includes('DTEND:20261215T020000Z'), 'two hours later');
  assert(ics.includes('UID:ABC234-20261215T000000Z@ourstop'));
  assert(ics.includes('DESCRIPTION:Meet near a\\,b\\;c. Plan: https://x.example/r/ABC234'), 'commas and semicolons escaped');
  assert(ics.includes('LOCATION:15 West 28 Street\\, New York\\, NY'));
  assert(ics.endsWith('END:VCALENDAR\r\n'));
  // A long description folds: every physical line is at most 75 octets, and unfolding restores it.
  const long = Plan.icsFor(plan, { code: 'ABC234', stop: 'Ünïcödé stop name '.repeat(8), link: 'https://x.example/r/ABC234', now });
  const lines = long.split('\r\n').filter(Boolean);
  for (const l of lines) assert(Buffer.byteLength(l, 'utf8') <= 75, 'line too long: ' + l);
  const unfolded = long.replace(/\r\n /g, '');
  assert(unfolded.includes('DESCRIPTION:Meet near Ünïcödé stop name'), 'unfolding restores the text');
  // A demo room has no link (it lives only in one browser): the description is just the stop.
  const demo = Plan.icsFor(plan, { code: 'ABC234', stop: 'Union Sq - 14 St', link: null, now });
  assert(demo.includes('DESCRIPTION:Meet near Union Sq - 14 St.\r\n'), 'demo: stop only');
  assert(!demo.includes('Plan:') && !demo.includes('http'), 'demo: no room link anywhere');
  const demoNoStop = Plan.icsFor(plan, { code: 'ABC234', stop: null, link: null, now });
  assert(!demoNoStop.split('BEGIN:VALARM')[0].includes('DESCRIPTION:'), 'demo without a stop: no event description line');
  assert(!demoNoStop.includes('http'));
  // Cloud room with no stop known: just the link.
  assert(Plan.icsFor(plan, { code: 'ABC234', link: 'https://x.example/r/ABC234', now })
    .includes('DESCRIPTION:Plan: https://x.example/r/ABC234\r\n'));
  assert.strictEqual(Plan.icsFor({ name: 'No time' }, {}), null, 'no meeting time, no file');
  assert.strictEqual(Plan.icsFor({ name: 'Old', at: 'not a date' }, {}), null);
});
// --- trips status ---------------------------------------------------------------
const tripRoom = (over) => Object.assign({ room: { code: 'ABC234', name: 'x', meet: null, bill: null }, people: [{ id: 'a' }, { id: 'b' }], votes: [] }, over);
const ledgerBill = (expenses, paid, origin) => ({ kind: 'ledger', origin: origin || 'ledger', expenses, paid: paid || {} });
const dinner = { id: 'e1', title: 'Dinner', cents: 3000, payerId: 'a', among: ['a', 'b'], taxTip: false };
test('tripStatus: ledger with no expenses', () => {
  const d = tripRoom({ room: { bill: ledgerBill([]) } });
  assert.strictEqual(Split.tripStatus(Split.tripSummary(d, 'a')).pill, 'No expenses yet');
});
test('tripStatus: ledger owe / owed / settled', () => {
  const d = tripRoom({ room: { bill: ledgerBill([dinner]) } });
  assert.deepStrictEqual([Split.tripStatus(Split.tripSummary(d, 'b')).pill, Split.tripStatus(Split.tripSummary(d, 'b')).tone], ['You owe $15.00', 'coral']);
  assert.strictEqual(Split.tripStatus(Split.tripSummary(d, 'a')).pill, 'You\'re owed $15.00');
  assert.strictEqual(Split.tripStatus(Split.tripSummary(d, 'a')).sub, 'Trip ledger · $30.00');
  const paid = tripRoom({ room: { bill: ledgerBill([dinner], { 'b>a': true }) } });
  assert.strictEqual(Split.tripStatus(Split.tripSummary(paid, 'b')).pill, 'Settled 🎉');
  assert.strictEqual(Split.tripStatus(Split.tripSummary(d, null)).pill, '$30.00 total', 'not in the room: show the total');
});
test('tripStatus: meetup stages', () => {
  const S = (d) => Split.tripStatus(Split.tripSummary(d, 'a')).pill;
  assert.strictEqual(S(tripRoom()), 'Picking a spot');
  const meet = { station: 'R01', name: 'Astoria-Ditmars Blvd' };
  assert.strictEqual(S(tripRoom({ room: { meet } })), 'Meeting at Astoria-Ditmars Blvd');
  const v = { id: 'v1', name: 'Lucali' };
  const votes = [{ person_id: 'a', venue_id: 'v1', venue: v, vote: 1 }, { person_id: 'b', venue_id: 'v1', venue: v, vote: 1 }];
  assert.strictEqual(S(tripRoom({ room: { meet }, votes })), 'Matched: Lucali');
  assert.strictEqual(S(tripRoom({ room: { meet }, votes: votes.slice(0, 1) })), 'Meeting at Astoria-Ditmars Blvd', 'one like is not a match');
  assert.strictEqual(S(tripRoom({ room: { meet: Object.assign({ plan: { venue: { id: 'v9', name: 'Di Fara' } } }, meet) }, votes })), 'Matched: Di Fara', 'a locked plan wins');
  const withBill = tripRoom({ room: { meet, bill: ledgerBill([dinner], {}, 'meetup') }, votes });
  const st = Split.tripStatus(Split.tripSummary(withBill, 'b'));
  assert.deepStrictEqual([st.pill, st.sub], ['You owe $15.00', 'Matched: Lucali']);
  assert.strictEqual(Split.tripStatus(Split.tripSummary(tripRoom({ room: { bill: { hostId: 'a' } } }), 'a')).pill, 'Picking a spot', 'a host-only bill is still a meetup');
});
test('tripStatus: entries saved before summaries existed', () => {
  assert.deepStrictEqual(Split.tripStatus(null, 'ledger'), { pill: '', tone: 'grey', sub: 'Trip ledger' });
});

// --- data freshness + offline shell ---------------------------------------------
test('subway.json GTFS is valid for 30+ more days (monthly workflow refreshes it)', () => {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(data.validTo);
  assert(m, 'validTo should be YYYYMMDD, got ' + data.validTo);
  const days = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.now()) / 864e5;
  assert(days > 30, `MTA GTFS ends ${data.validTo} (${Math.round(days)} days): run scripts/build_subway.py`);
});
test('subway.json still has 496 stations', () => assert.strictEqual(data.stations.length, 496));
test('sw.js precaches every same-origin file index.html loads', () => {
  const fs = require('fs');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const shell = JSON.parse(/const SHELL = (\[[\s\S]*?\n\]);/.exec(sw)[1].replace(/'/g, '"').replace(/,\s*\]$/, ']'));
  const refs = [...html.matchAll(/(?:src|href)="([^"#:]+)"/g)].map((r) => r[1]).filter((u) => /^(js|css|vendor)\//.test(u));
  assert(refs.length > 5, 'found ' + refs.length + ' local scripts/styles');
  const missing = refs.filter((u) => !shell.includes(u));
  assert.deepStrictEqual(missing, [], 'add to SHELL in sw.js');
  for (const f of shell) if (f !== './') assert(fs.existsSync(path.join(__dirname, '..', f)), 'SHELL file missing: ' + f);
});

// --- mirrored photos (scripts/mirror_photos.py) -------------------------------------
test('photo fields: img/p/<16 hex>.webp with an existing file, or https (until mirrored)', () => {
  const fs = require('fs');
  let local = 0, remote = 0;
  for (const dir of ['places', 'fun']) {
    for (const f of fs.readdirSync(path.join(__dirname, '../data', dir))) {
      for (const r of JSON.parse(fs.readFileSync(path.join(__dirname, '../data', dir, f), 'utf8')).p) {
        const u = r[10];
        if (!u) continue;
        if (/^https:\/\//.test(u)) { remote++; continue; }
        assert(/^img\/p\/[0-9a-f]{16}\.webp$/.test(u), 'bad photo field ' + u);
        assert(fs.existsSync(path.join(__dirname, '..', u)), 'missing mirrored file ' + u);
        local++;
      }
    }
  }
  console.log(`     photos: ${local} mirrored, ${remote} still remote`);
});
test('PintuPlaces.safeImg allows own img/p paths and https only', () => {
  const P = (() => { const vm = require('vm'), fs = require('fs'); const ctx = { window: { PintuSubway: {}, URL } }; ctx.window.window = ctx.window; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/places.js'), 'utf8'), ctx.window); return ctx.window.PintuPlaces; })();
  assert.strictEqual(P.safeImg('img/p/0123456789abcdef.webp'), 'img/p/0123456789abcdef.webp');
  assert.strictEqual(P.safeImg('https://a.com/x.jpg'), 'https://a.com/x.jpg');
  for (const bad of ['http://a.com/x.jpg', 'img/p/../x.webp', 'img/p/xyz.webp', '//evil.com/a.jpg', 'javascript:1', '/img/p/0123456789abcdef.webp', '']) assert.strictEqual(P.safeImg(bad), '', bad);
});
test('mirror_photos.py: url -> filename and end-to-end fixture self-test (stub or NudeNet)', () => {
  const r = require('child_process').spawnSync('python3', ['-I', path.join(__dirname, '../scripts/test_mirror_photos.py')], { encoding: 'utf8', env: { ...process.env, MIRROR_TEST_STUB: '1' } });
  if (r.error) return console.log('     (python3 not found, skipped)');
  if (/(No module named 'PIL'|from PIL|PIL\/)/.test(r.stderr)) return console.log('     (Pillow not installed, skipped)');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

// --- photo host allowlist (scripts/build_extras.py photo_host_ok) --------------------
const pyRun = (args) => require('child_process').spawnSync('python3', ['-I', path.join(__dirname, '../scripts/photo_report.py'), ...args], { encoding: 'utf8' });
const hasPython = !(pyRun(['--selftest']).error);
test('photo allowlist: rule accepts own domain + known CDNs, rejects strangers', () => {
  if (!hasPython) return console.log('     (python3 not found, skipped)');
  const r = pyRun(['--selftest']);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
test('photo allowlist: existing data/places + data/fun photos mostly pass (prints the drop count)', () => {
  if (!hasPython) return console.log('     (python3 not found, skipped)');
  const r = pyRun([path.join(__dirname, '../data')]);
  assert.strictEqual(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout.trim().split('\n')[0]);
  console.log(`     photos ${o.photos_before} -> ${o.photos_after} (${o.would_drop} would be dropped; list: python3 -I scripts/photo_report.py --list)`);
  assert(o.photos_before > 1000, 'expected photos in data');   // mirrored rows (img/p/) count as kept
  assert(o.would_drop / o.photos_before < 0.05, 'more than 5% of photos fail the host rule: ' + JSON.stringify(o.dropped_hosts));
});

test('data-shrink guard: previous_count matches meta.json; < 70% is refused, >= 70% passes', () => {
  if (!hasPython) return console.log('     (python3 not found, skipped)');
  const code = `
import sys, json
sys.path.insert(0, ${JSON.stringify(path.join(__dirname, '../scripts'))})
import build_extras as b
d = ${JSON.stringify(path.join(__dirname, '../data'))}
meta = json.load(open(d + '/meta.json'))
assert b.previous_count(d + '/places', 'places') == meta['places'], 'previous_count != meta.places'
b.refuse_if_shrunk('places', 7, 10)
try:
    b.refuse_if_shrunk('places', 6, 10); sys.exit('guard did not fire')
except SystemExit as e:
    assert 'Refusing to write' in str(e), e
b.refuse_if_shrunk('places', 0, 0)
print('ok')`;
  const r = require('child_process').spawnSync('python3', ['-I', '-c', code], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});

// --- CloudStore live-sync fallback ------------------------------------------------
function fakeCloud(opts) {
  const fs = require('fs'), vm = require('vm');
  const channels = [];
  const db = {
    channel(name) {
      const ch = { name, handlers: {}, cb: null,
        on(t, f, h) { ch.handlers[f.event] = h; return ch; },
        subscribe(cb) { ch.cb = cb; return ch; } };
      channels.push(ch);
      return ch;
    },
    removeChannel(ch) { ch.removed = true; },
  };
  const win = { crypto: require('crypto').webcrypto, localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, setInterval, clearInterval, Date,
    supabase: { createClient: () => db } };
  win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), win);
  const st = win.PintuStore.createStore({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' });
  return { st, channels };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
testAsync('CloudStore.subscribe: polls while the channel is not SUBSCRIBED, stops when it is', async () => {
  const { st, channels } = fakeCloud();
  let n = 0;
  const off = st.subscribe('ABCDEFGHJ', () => n++, { debounceMs: 10, pollMs: 40, joinWaitMs: 60 });
  await sleep(30); assert.strictEqual(n, 0, 'no polling before the join wait');
  await sleep(150); assert(n >= 2, 'never subscribed -> polls, got ' + n);
  channels[0].cb('SUBSCRIBED');
  await sleep(30); const after = n; await sleep(150);
  assert.strictEqual(n, after, 'no more polling once SUBSCRIBED');
  channels[0].cb('CHANNEL_ERROR');                     // immediate reload + polling resumes
  await sleep(150); assert(n >= after + 3, 'polling resumed after CHANNEL_ERROR: ' + n);
  channels[0].cb('SUBSCRIBED'); await sleep(30);
  const again = n; await sleep(120); assert.strictEqual(n, again, 'stopped again');
  channels[0].cb('TIMED_OUT'); await sleep(100); const t = n; assert(t > again);
  off(); await sleep(120); assert.strictEqual(n, t, 'unsubscribe stops polling');
  assert(channels[0].removed, 'channel removed');
});
testAsync('CloudStore.subscribe: bursts of "changed" collapse to a leading + one trailing reload', async () => {
  const { st, channels } = fakeCloud();
  let n = 0;
  const off = st.subscribe('ABCDEFGHJ', () => n++, { debounceMs: 80, pollMs: 100000, joinWaitMs: 100000 });
  channels[0].cb('SUBSCRIBED');
  for (let i = 0; i < 20; i++) channels[0].handlers.changed();
  assert.strictEqual(n, 1, 'first signal reloads at once');
  await sleep(150);
  assert.strictEqual(n, 2, 'the other 19 became one trailing reload, got ' + n);
  await sleep(120);
  channels[0].handlers.changed();
  assert.strictEqual(n, 3, 'a signal after a quiet period reloads immediately');
  off();
  channels[0].handlers.changed(); await sleep(120);
  assert.strictEqual(n, 3, 'nothing fires after unsubscribe');
});

// --- room path links: api/r.js ----------------------------------------------
const roomApi = require('../api/r.js');
const H = roomApi.helpers;
const SAMPLE = '<html><head><title>OurStop — x</title>\n<meta property="og:title" content="OurStop — x">\n<meta property="og:description" content="old">\n<meta property="og:url" content="https://pintu-nyc.vercel.app/">\n<meta name="twitter:title" content="OurStop — x">\n<meta name="twitter:description" content="old">\n</head><body></body></html>';
const metaOf = (html, key) => { const m = new RegExp('<meta\\s+(?:property|name)="' + key + '"\\s+content="([^"]*)"').exec(html); return m && H.unescape(m[1]); };

test('room codes: 6-10 letters/digits, case-insensitive, nothing else', () => {
  assert.strictEqual(H.validCode('abc123'), 'ABC123');
  assert.strictEqual(H.validCode('ABCDEFGHJK'), 'ABCDEFGHJK');
  assert.strictEqual(H.validCode('ABCDE'), '', 'too short');
  assert.strictEqual(H.validCode('ABCDEFGHJKL'), '', 'too long');
  assert.strictEqual(H.validCode('ABC-12'), '', 'punctuation');
  assert.strictEqual(H.validCode('ABC/../'), '', 'path traversal');
  assert.strictEqual(H.validCode(undefined), '');
});
test('escape covers < > & " \'', () => {
  assert.strictEqual(H.esc(`<script>"&'</script>`), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
});
test('buildMeta replaces title, og:* and twitter:* and escapes values', () => {
  const out = H.buildMeta(SAMPLE, { title: 'A & <b> · OurStop', description: 'say "hi"', url: 'https://x.test/r/ABCDEF' });
  assert(out.includes('<title>A &amp; &lt;b&gt; · OurStop</title>'), out);
  assert.strictEqual(metaOf(out, 'og:title'), 'A & <b> · OurStop');
  assert.strictEqual(metaOf(out, 'og:description'), 'say "hi"');
  assert.strictEqual(metaOf(out, 'og:url'), 'https://x.test/r/ABCDEF');
  assert.strictEqual(metaOf(out, 'twitter:title'), 'A & <b> · OurStop');
  assert.strictEqual(metaOf(out, 'twitter:description'), 'say "hi"');
  assert(!out.includes('<b>'), 'no raw markup from room text');
});
test('previewText: host first name, headcount, no sentence for a missing host', () => {
  const p = H.previewText({ name: "Alex's meetup" }, [{ name: 'Alex Kim' }, { name: 'Bo' }]);
  assert.strictEqual(p.title, "Alex's meetup · OurStop");
  assert(p.description.includes('Alex wants to find a fair place to meet.'), p.description);
  assert(p.description.includes('2 friends are in'), p.description);
  assert(H.previewText({ name: 'X' }, [{ name: 'Solo' }]).description.includes('1 friend is in'));
  assert(H.previewText({ name: 'X' }, []).description.startsWith('Find a fair place to meet.'));
});

function fakeRes() {
  return { statusCode: 200, headers: {}, body: undefined, ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    send(b) { this.body = b; this.ended = true; return this; },
    end(b) { if (b !== undefined) this.body = b; this.ended = true; return this; } };
}
async function withFetch(stub, fn) {
  const real = global.fetch;
  global.fetch = stub;
  try { await fn(); } finally { global.fetch = real; }
}
const indexStub = async (url) => {
  if (String(url).endsWith('/index.html')) return new Response(SAMPLE, { status: 200 });
  throw new Error('unexpected ' + url);
};
const req = (code, host = 'pintu-nyc.vercel.app') => ({ query: { code }, headers: { host } });

testAsync('api/r: room found -> 200 with room preview tags (room_preview, no get_room)', async () => {
  let rpcBody = null;
  const seen = [];
  await withFetch(async (url, opts) => {
    if (String(url).includes('/rest/v1/rpc/')) {
      seen.push(String(url).split('/rpc/')[1]);
      rpcBody = JSON.parse(opts.body);
      assert(opts.headers.Authorization.startsWith('Bearer '), 'anon key sent as bearer');
      return new Response(JSON.stringify({ name: "Alex's meetup", host: 'Alex', count: 2 }), { status: 200 });
    }
    return indexStub(url);
  }, async () => {
    const res = fakeRes();
    await roomApi(req('abcdef1234'), res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.headers['content-type'], 'text/html; charset=utf-8');
    assert.strictEqual(res.headers['cache-control'], 'public, s-maxage=15, stale-while-revalidate=30');
    assert.deepStrictEqual(seen, ['room_preview'], 'one RPC call: room_preview');
    assert.deepStrictEqual(rpcBody, { p_code: 'ABCDEF1234' });
    assert.strictEqual(metaOf(res.body, 'og:title'), "Alex's meetup · OurStop");
    assert(metaOf(res.body, 'og:description').includes('2 friends are in'));
    assert.strictEqual(metaOf(res.body, 'og:url'), 'https://pintu-nyc.vercel.app/r/ABCDEF1234');
    assert(!res.body.includes('<base'), 'no <base> tag (the CSP has base-uri none)');
    assert(!/(src|href)="(?![a-z][a-z0-9+.-]*:|\/|#)/i.test(res.body), 'every relative src/href is rewritten to start with /');
    assert.strictEqual(res.headers['x-robots-tag'], 'noindex, nofollow');
    assert(res.body.includes('<meta name="robots" content="noindex, nofollow">'), 'robots meta in head');
  });
});
testAsync('api/r: invalid code -> plain index, no room lookup', async () => {
  let calls = 0;
  await withFetch(async (url) => { calls++; return indexStub(url); }, async () => {
    const res = fakeRes();
    await roomApi(req('nope!'), res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(calls, 1, 'only index.html fetched');
    assert.strictEqual(metaOf(res.body, 'og:title'), 'OurStop — x');
  });
});
testAsync('api/r: room fetch throws -> plain index', async () => {
  await withFetch(async (url) => {
    if (String(url).includes('/rest/v1/rpc/')) throw new Error('network down');
    return indexStub(url);
  }, async () => {
    const res = fakeRes();
    await roomApi(req('ABCDEF1234'), res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(metaOf(res.body, 'og:title'), 'OurStop — x');
  });
});
testAsync('api/r: room_preview not deployed (404) -> falls back to get_room', async () => {
  const seen = [];
  await withFetch(async (url, opts) => {
    if (String(url).includes('/rest/v1/rpc/')) {
      const name = String(url).split('/rpc/')[1];
      seen.push(name + ' ' + JSON.parse(opts.body).p_code);
      if (name === 'room_preview') return new Response('{"code":"PGRST202"}', { status: 404 });
      return new Response(JSON.stringify({ room: { name: 'Old path' }, people: [{ name: 'Cy Ng' }], votes: [] }), { status: 200 });
    }
    return indexStub(url);
  }, async () => {
    const res = fakeRes();
    await roomApi(req('abcdef1234'), res);
    assert.strictEqual(res.statusCode, 200);
    assert.deepStrictEqual(seen, ['room_preview ABCDEF1234', 'get_room ABCDEF1234']);
    assert.strictEqual(metaOf(res.body, 'og:title'), 'Old path · OurStop');
    assert(metaOf(res.body, 'og:description').includes('Cy wants to find a fair place to meet.'));
    assert(metaOf(res.body, 'og:description').includes('1 friend is in'));
  });
});
testAsync('api/r: room_preview returns null (no such room) -> plain index, no get_room', async () => {
  const seen = [];
  await withFetch(async (url) => {
    if (String(url).includes('/rest/v1/rpc/')) {
      seen.push(String(url).split('/rpc/')[1]);
      return new Response('null', { status: 200 });
    }
    return indexStub(url);
  }, async () => {
    const res = fakeRes();
    await roomApi(req('ABCDEF1234'), res);
    assert.deepStrictEqual(seen, ['room_preview']);
    assert.strictEqual(metaOf(res.body, 'og:title'), 'OurStop — x');
  });
});
test('summarize + previewFrom: the room_preview shape gives the same text as the full room', () => {
  const people = [{ name: '  Alex  Kim ' }, { name: 'Bo' }];
  const full = H.previewText({ name: 'Dinner' }, people);
  const fromRpc = H.previewFrom({ name: 'Dinner', host: H.summarize({ name: 'Dinner' }, people).host, count: 2 });
  assert.deepStrictEqual(fromRpc, full);
  assert.deepStrictEqual(H.summarize({ name: 'Dinner' }, people), { name: 'Dinner', host: 'Alex', count: 2 });
});
testAsync('api/r: index unreachable -> 302 to the hash route', async () => {
  await withFetch(async () => { throw new Error('down'); }, async () => {
    const res = fakeRes();
    await roomApi(req('ABCDEF1234'), res);
    assert.strictEqual(res.statusCode, 302);
    assert.strictEqual(res.headers.location, '/#/r/ABCDEF1234');
  });
});

// --- room settings: organizer token, atomic ledger ops (js/store.js loaded in a sandbox) ----
function loadStore() {
  const fs = require('fs'), vm = require('vm'), mem = {};
  const ctx = {
    console,
    localStorage: { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } },
    crypto: require('crypto').webcrypto, btoa,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/store.js'), 'utf8'), ctx);
  return ctx.PintuStore;
}
const TOKEN = 'AbCdEf0123456789_-xyz';
const plain = (x) => JSON.parse(JSON.stringify(x));   // sandbox objects come from another realm
const expense = (id, cents) => ({ id, title: id, cents, payerId: 'p1', among: ['p1', 'p2'], taxTip: false, tipPct: 20 });

test('organizer fragment: ?admin= is split off, the route is kept, a malformed token is ignored', () => {
  const S = loadStore();
  assert.deepStrictEqual(plain(S.splitAdminHash('#/r/ABCDEF1234/settings?admin=' + TOKEN)), { hash: '#/r/ABCDEF1234/settings', admin: TOKEN });
  assert.deepStrictEqual(plain(S.splitAdminHash('#/r/ABCDEF1234?admin=short')), { hash: '#/r/ABCDEF1234', admin: null });
  assert.deepStrictEqual(plain(S.splitAdminHash('#/r/ABCDEF1234/room')), { hash: '#/r/ABCDEF1234/room', admin: null });
  assert.deepStrictEqual(plain(S.splitAdminHash('#/r/ABCDEF1234/settings?admin=bad token!')), { hash: '#/r/ABCDEF1234/settings', admin: null });
});

test('organizer token: 32 base64url characters, different every time', () => {
  const S = loadStore();
  const a = S.newAdminToken(), b = S.newAdminToken();
  assert(/^[A-Za-z0-9_-]{32}$/.test(a), a);
  assert.notStrictEqual(a, b);
});

testAsync('LocalStore ledger: add two, update one, remove one, order kept, bill fields kept', async () => {
  const st = loadStore().createLocalStore();
  const code = await st.createRoom('Trip', TOKEN);
  await st.ledgerAdd(code, expense('a', 1000));
  await st.ledgerAdd(code, expense('b', 2000));
  await st.ledgerAdd(code, expense('c', 3000));
  await st.ledgerUpdate(code, 'b', expense('b', 2500));
  await st.ledgerRemove(code, 'a');
  const d = await st.load(code);
  assert.deepStrictEqual(plain(d.room.bill.expenses.map((e) => [e.id, e.cents])), [['b', 2500], ['c', 3000]]);
  assert.strictEqual(d.room.bill.kind, 'ledger');
  assert.strictEqual(d.room.bill.origin, 'meetup');
  assert.strictEqual(d.admin, undefined, 'load never returns the organizer token');
  await assert.rejects(st.ledgerUpdate(code, 'zz', expense('zz', 1)), /Expense not found/);
  await assert.rejects(st.ledgerAdd(code, { ...expense('x', 1), cents: 1.5 }), /amount is invalid/);
  await st.ledgerRemove(code, 'missing');   // removing something already gone is fine
  assert.strictEqual((await st.load(code)).room.bill.expenses.length, 2);
});

testAsync('LocalStore.deleteRoom: a room with a token needs the matching token', async () => {
  const st = loadStore().createLocalStore();
  const code = await st.createRoom('Trip', TOKEN);
  assert.strictEqual(await st.deleteRoom(code, 'not-the-token-at-all-really'), false);
  assert.notStrictEqual(await st.load(code), null);
  assert.strictEqual(await st.deleteRoom(code, TOKEN), true);
  assert.strictEqual(await st.load(code), null);
});

// Sync tests above; async ones (store round-trips) run last, then the verdict.
(async () => {
  for (const [name, fn] of asyncTests) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failed++; console.log('FAIL ' + name + '\n     ' + e.message); }
  }
  console.log(failed ? `\n${failed} failed` : '\nall passed');
  process.exit(failed ? 1 : 0);
})();
