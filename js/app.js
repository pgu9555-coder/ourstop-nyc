/* OurStop — app UI.
 * Hash routes (one screen each, see design/v1):
 *   #/                 Home                 #/meet            Create or join a meetup room
 *   #/r/CODE           Where everyone starts #/r/CODE/spots  Meetup spots (ranked stops)
 *   #/r/CODE/food      Pick a spot           #/r/CODE/room   Room code and members
 *   #/r/CODE/settings  Room settings (organizer: copy link, delete)
 *   #/r/CODE/settings?admin=TOKEN  Organizer link: stores TOKEN for this room, then drops the query
 *   #/r/CODE/ledger    Trip ledger           #/ledger        Start a ledger
 *   #/spin             Who pays · Spinner    #/trips         My trips
 *   #/privacy          Privacy               #/terms         Terms
 *   #/contact          Contact
 */
(function () {
  'use strict';

  // Path links (/r/CODE, what chat previews point to) open the same room as #/r/CODE.
  // Runs before boot() starts the router.
  (function () {
    var m = /^\/r\/([A-Za-z0-9]{6,10})\/?$/.exec(location.pathname);
    if (m) { try { history.replaceState(null, '', '/#/r/' + m[1].toUpperCase()); } catch (e) { /* no history API */ } }
  })();

  var CFG = window.PINTU_CONFIG || {};
  var store = window.PintuStore.createStore(CFG);
  // Demo rooms (#/demo) always use a local store, so they work offline and never touch Supabase.
  var localStore = store.mode === 'local' ? store : window.PintuStore.createLocalStore();
  var DEMO_KEY = 'pintu_demo_code';
  function isDemo(code) { return !!code && code === lsGet(DEMO_KEY); }
  function storeFor(code) { return isDemo(code) ? localStore : store; }
    var Split = window.PintuSplit, Places = window.PintuPlaces, Plan = window.PintuPlan;
  var $app = document.getElementById('app');

  var subway = null, stationIdx = {};
  // Avatar slots cycle through eight accents (CSS --coral-dot, --sage, --blue, --gold, --pink, --violet,
  // --olive, --teal); the same index drives the avatar, the name colour on Results, and the map pin.
  var SLOT = ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7'];
  var SLOT_HEX = ['#E89A7E', '#5E8A6E', '#3E6E8E', '#B8842A', '#A8506E', '#7258A8', '#6F7A2A', '#2E8A8A'];
  var SLOT_INK = ['#C05B3C', '#3F6E52', '#3E6E8E', '#8F6418', '#974462', '#634A96', '#5A6420', '#236F70'];

  // Screen state. Room data (S.data) is reloaded from the store; everything else is UI memory.
  var S = {
    route: null, code: null, data: null, me: null, unsub: null, dirty: false, tripFilter: 'all',
    map: null, optionsKey: '', options: [], optionsPeople: [], addingFriend: false, originHits: {},
    venueKind: 'food', venueRadius: 600, venues: {}, venueLoading: false, venueError: '', pickId: null, foodFilter: 'all',
    spotSort: 'fair', spotRowKey: '', spotLeft: 0,
    whenOpen: false, planSeen: {}, planPeek: false,
    openPerson: null, sheetWhen: false,   // room screen: expanded person row (null = default), sheet's Leaving control
  };

  // ------------------------------------------------------------ icons (copied from the mockups)
  var ICON = {
    back: '<path d="M15 5l-7 7 7 7"/>',
    home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
    ticket: '<path d="M3 9a3 3 0 0 0 0 6v3h18v-3a3 3 0 0 0 0-6V6H3z"/>',
    route: '<circle cx="9" cy="8" r="3"/><path d="M9 11v2"/><path d="M4 20l5-7 5 7"/><path d="M15 5l5 0"/><path d="M18 2l3 3-3 3"/>',
    spin: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    dollar: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M14.5 9.5c-.4-.9-1.3-1.3-2.5-1.3-1.4 0-2.4.7-2.4 1.7 0 2.4 5 1.2 5 3.7 0 1-1.1 1.8-2.6 1.8-1.3 0-2.3-.5-2.7-1.4"/><path d="M12 7v1.2M12 15.4v1.1"/>',
    receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    pin: '<path d="M12 21s-6-5.4-6-11a6 6 0 0 1 12 0c0 5.6-6 11-6 11z"/><circle cx="12" cy="10" r="2.2"/>',
    people: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3 2.8-4.6 5.5-4.6s4.9 1.6 5.5 4.6"/><circle cx="17" cy="9" r="2.4"/><path d="M16.5 14.6c2.2.2 3.6 1.6 4 4"/>',
    person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
    locate: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    share: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    cal: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.2"/><circle cx="15" cy="15" r="1.2"/><circle cx="15" cy="9" r="1.2"/><circle cx="9" cy="15" r="1.2"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    food: '<path d="M3 12h18a9 9 0 0 1-18 0z"/><path d="M8 8c0-2 1-3 2-3M12 8c0-2 1-3 2-3M16 8c0-2 1-3 2-3"/>',
  };
  function icon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true">' + ICON[name] + '</svg>';
  }

  // ------------------------------------------------------------ helpers
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function mins(sec) { return Math.max(1, Math.round(sec / 60)); }
  var toastTimer;
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); t.setAttribute('aria-live', 'polite'); }
    // An open modal dialog sits above the page (and makes it inert), so show the toast inside it.
    var host = document.querySelector('dialog[open]') || document.body;
    if (t.parentNode !== host) host.appendChild(t);
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }
  // Back to the page when a dialog closes, so a dialog redrawing its content never takes the toast with it.
  document.addEventListener('close', function (e) {
    var t = document.getElementById('toast');
    if (t && e.target.tagName === 'DIALOG' && e.target.contains(t)) document.body.appendChild(t);
  }, true);
  // Polite screen-reader message via the visually hidden #sr-status region.
  var announceTimer;
  function announce(msg) {
    var el = $('#sr-status'); if (!el) return;
    el.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () { el.textContent = msg; }, 60);
  }
  // Errors shown to people are plain English; the raw error goes to the console.
  var NET_MSG = 'Couldn\'t reach the server — check your connection and try again.';
  function isNetworkError(e) {
    var m = String((e && e.message) || e || '');
    return (typeof navigator !== 'undefined' && navigator.onLine === false) ||
      /failed to fetch|networkerror|network request failed|load failed|fetch failed|timed? ?out|err_|offline|aborted/i.test(m);
  }
  function friendlyError(e) {
    var m = String((e && e.message) || '');
    if (/rate_limited/.test(m)) return 'Too many tries from this network. Wait a minute and try again.';
    if (isNetworkError(e)) return NET_MSG;
    if (/JWT|permission denied|row-level security|not authorized|401|403/i.test(m)) return 'The server said no to that change. Reload and try again.';
    if (!m || /^(TypeError|SyntaxError|ReferenceError)\b|undefined|null|JSON/i.test(m) || m.length > 120) return 'Something went wrong — try again.';
    return m;   // our own messages ("Room not found", "Could not create a room code…") are already plain
  }
  function fail(e) { console.error(e); toast(friendlyError(e)); }
  function bullet(r) {
    var wide = r.label.length > 1 ? ' wide' : '';
    return '<span class="bullet' + wide + '" style="background:' + r.color + ';color:' + r.text + '" title="' +
      esc(r.label) + ' train">' + esc(r.label) + '</span>';
  }
  function stationBullets(st) {
    return '<span class="bullets">' + st.routes.map(function (r) { return bullet(subway.routes[r]); }).join('') + '</span>';
  }
  function legsHTML(legs) {
    if (!legs.length) return '<span class="walk">walk</span>';
    return '<span class="bullets">' + legs.map(function (l) { return bullet(subway.routes[l.route]); })
      .join('<span class="walk" aria-hidden="true">›</span>') + '</span>';
  }
  function placesHTML(st) {
    if (!st.places || !st.places.count) return '';
    var n = st.places.count, approx = n >= 100 ? Math.round(n / 10) * 10 : n;
    var top = st.places.top.length ? ' · ' + st.places.top.slice(0, 3).map(esc).join(', ') : '';
    return '<div class="places num">' + (n >= 100 ? '~' : '') + approx + ' places to eat within 10 min' + top + '</div>';
  }
  function initial(name) { return esc((name || '?').trim().charAt(0).toUpperCase() || '?'); }
  function avatar(p, i, size) {
    return '<span class="avatar' + (size ? ' ' + size : '') + ' ' + SLOT[i % SLOT.length] + '" aria-hidden="true">' + initial(p.name) + '</span>';
  }
  function peopleList() { return (S.data && S.data.people) || []; }
  function personIndex(id) { return peopleList().findIndex(function (p) { return p.id === id; }); }
  function personName(id) { var p = peopleList()[personIndex(id)]; return p ? p.name : 'Someone'; }
  function roomUrl(code) { return location.origin + location.pathname + '#/r/' + code; }
  // The public link for a cloud room: the /r/CODE path, which chat apps unfurl with a preview.
  // A demo room lives only in this browser, so it has no link to share.
  function cloudLink(code) { return isDemo(code) ? null : location.origin + '/r/' + code; }
  var ATTRIBUTION = 'Made with OurStop \u2014 the fair place to meet in NYC.';

  // Small per-browser memory. Every read and write is guarded: private mode can throw.
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { /* private mode */ } }
  // Organizer token for a room this browser created (or opened from an organizer link). Never sent
  // anywhere except delete_room, and never put in a share link.
  function adminKey(code) { return 'pintu_admin_' + code; }
  function getAdmin(code) {
    var t = lsGet(adminKey(code));
    return t && /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null;
  }
  function getMe(code) { return lsGet('pintu_me_' + code); }
  function setMe(code, id) { lsSet('pintu_me_' + code, id); S.me = id; }
  function savedName() { return lsGet('pintu_name') || ''; }

  var TRIPS_KEY = 'pintu_trips_v1';
  function loadTrips() {
    try {
      var list = JSON.parse(lsGet(TRIPS_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function saveTrips(list) { lsSet(TRIPS_KEY, JSON.stringify(list)); }
  function forgetTrip(code) { saveTrips(loadTrips().filter(function (t) { return t.code !== code; })); }
  /** Remember a room this browser has opened (the Trips screen lists these). */
  // Each entry: {code, name, kind, lastOpened, sum}; sum is a Split.tripSummary() snapshot
  // for the status badge (null on entries saved before summaries existed, filled in on the next load).
  function rememberTrip(code, name, kind) {
    var all = loadTrips(), old = all.filter(function (t) { return t.code === code; })[0];
    var list = all.filter(function (t) { return t.code !== code; });
    list.unshift({ code: code, name: name, kind: kind, lastOpened: Date.now(), sum: (old && old.sum) || null });
    saveTrips(list.slice(0, 200));
  }
  /** Refresh a remembered trip's name and status from loaded room data. Returns the entry (or null). */
  function noteTripSummary(code, d, me) {
    if (!code || !d || !d.room || isDemo(code)) return null;
    var list = loadTrips(), t = list.filter(function (x) { return x.code === code; })[0];
    if (!t) return null;
    var sum = Split.tripSummary(d, me), meet = d.room.meet;
    // The last plan stays on the trip after "Change plan" (it is what "Meet again" starts from).
    var lastPlan = meet && meet.plan && meet.plan.name
      ? { place: String(meet.plan.name).slice(0, 60), stop: meet.name ? String(meet.name).slice(0, 60) : null }
      : (t.lastPlan || null);
    var others = (d.people || []).filter(function (p) { return p.id !== me; }).slice(0, 20)
      .map(function (p) { return { name: String(p.name).slice(0, 40), origin: p.origin || null }; });
    var same = JSON.stringify([t.sum, t.name, t.kind, t.lastPlan || null, t.people || null]) ===
      JSON.stringify([sum, d.room.name, sum.kind, lastPlan, others]);
    if (same) return t;
    t.sum = sum; t.name = d.room.name; t.kind = sum.kind; t.lastPlan = lastPlan; t.people = others;
    saveTrips(list);
    return t;
  }

  function toSubwayOrigin(o) {
    if (!o) return null;
    if (o.station) return stationIdx[o.station] === undefined ? null : { station: stationIdx[o.station] };
    if (typeof o.lat === 'number') return { lat: o.lat, lon: o.lon };
    return null;
  }

  // ------------------------------------------------------------ hangout time (New York)
  function nyNow() {
    var parts = {};
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
      .forEach(function (x) { parts[x.type] = x.value; });
    return { date: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute };
  }
  /** {date, time, dow (0=Sun), min (minutes after midnight), isNow} */
  function hangoutTime() {
    var w = S.data && S.data.room.meet_time;
    var isNow = !(w && w.date && w.time);
    var base = isNow ? nyNow() : w;
    var hm = base.time.split(':');
    return { date: base.date, time: base.time, dow: new Date(base.date + 'T00:00:00Z').getUTCDay(),
      min: (+hm[0]) * 60 + (+hm[1]), isNow: isNow };
  }
  function currentPeriod() { return window.PintuSubway.Subway.periodFor(hangoutTime()); }
  function periodLabel(id) {
    var p = subway.periods.find(function (x) { return x.id === id; });
    return p ? p.label.toLowerCase().replace(/^(saturday|sunday)/, function (d) { return d[0].toUpperCase() + d.slice(1); }) : '';
  }
  window.PintuApp = { hangoutTime: hangoutTime, partySize: function () { return peopleList().length || 2; } };

  // ------------------------------------------------------------ routing
  function parseRoute(hash) {
    var h = (hash || '').replace(/^#/, '').replace(/\/+$/, '');
    var m = h.match(/^\/r\/([A-Za-z0-9]{6,10})(?:\/(spots|food|room|ledger|settings))?$/i);
    if (m) {
      var sub = (m[2] || '').toLowerCase();
      return { name: { '': 'where', spots: 'spots', food: 'food', room: 'share', ledger: 'ledger', settings: 'settings' }[sub], code: m[1].toUpperCase() };
    }
    if (/^\/r(\/|$)/i.test(h)) return { name: 'home', badRoom: true };   // #/r/NOPE, #/r/ABC
    if (h === '/meet') return { name: 'meet' };
    if (h === '/demo') return { name: 'demo' };
    if (h === '/ledger') return { name: 'ledger_new' };
    if (h === '/spin') return { name: 'spin' };
    if (h === '/trips') return { name: 'trips' };
    if (h === '/privacy') return { name: 'privacy' };
    if (h === '/terms') return { name: 'terms' };
    if (h === '/contact') return { name: 'contact' };
    return { name: 'home' };
  }

  var lastRouteKey = null;
  function route() {
    // Organizer link (#/r/CODE/settings?admin=TOKEN): keep the token for this room, then drop the
    // query at once so it is not left in history or in a screenshot.
    var split = window.PintuStore.splitAdminHash(location.hash);
    if (split.hash !== location.hash) {
      var adminCode = parseRoute(split.hash).code;
      if (adminCode && split.admin) lsSet(adminKey(adminCode), split.admin);
      try { history.replaceState(null, '', location.pathname + location.search + split.hash); } catch (e) { /* no history API */ }
    }
    // A different screen starts at the top. Same-route redraws (votes, realtime) come through
    // render() and never reach this line, and the wake retry keeps its scroll too.
    var routeKey = split.hash.split('?')[0];
    if (routeKey !== lastRouteKey) { lastRouteKey = routeKey; window.scrollTo(0, 0); }
    var r = parseRoute(location.hash);
    S.route = r.name;
    if (!r.code) leaveRoom();
    if (r.name === 'home') {
      renderHome();
      if (r.badRoom) toast('That link doesn\'t look like a room code');
      return;
    }
    if (r.name === 'trips') return renderTrips();
    if (r.name === 'meet') return renderMeet();
    if (r.name === 'demo') return startDemo();
    if (r.name === 'ledger_new') return renderLedgerNew();
    if (r.name === 'spin') return renderSpin();
    if (r.name === 'privacy') return renderPrivacy();
    if (r.name === 'terms') return renderTerms();
    if (r.name === 'contact') return renderContact();
    return routeRoom(r);
  }

  function leaveRoom() {
    if (S.unsub) S.unsub();
    if (S.map) { S.map.remove(); S.map = null; }
    S.unsub = null; S.data = null; S.code = null; S.me = null; S.dirty = false; S.whenOpen = false;
    S.openPerson = null; S.sheetWhen = false;
  }

  // ------------------------------------------------------------ shell
  function topbar(title, back, right) {
    return '<header class="topbar">' +
      (back ? '<a class="back" href="' + esc(back) + '" aria-label="Back">' +
        '<svg class="icon" viewBox="0 0 24 24" style="stroke-width:2.2" aria-hidden="true">' + ICON.back + '</svg></a>' : '<span class="slot"></span>') +
      '<h1>' + esc(title) + '</h1>' + (right || '<span class="slot"></span>') + '</header>';
  }
  function tabbar(active) {
    return '<nav class="tabbar" aria-label="Main">' +
      '<a class="tab-brand" href="#/" aria-label="OurStop home"><img src="img/icon.svg" alt="" width="28" height="28">OurStop</a>' +
      '<a href="#/" ' + (active === 'home' ? 'aria-current="page"' : '') + '>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' + ICON.home + '</svg>Home</a>' +
      '<a href="#/trips" ' + (active === 'trips' ? 'aria-current="page"' : '') + '>' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">' + ICON.ticket + '</svg>Trips</a>' +
      '</nav>';
  }
  function footerHTML() {
    var valid = subway && subway.validTo ? ' (schedules valid through ' +
      subway.validTo.replace(/(\d{4})(\d{2})(\d{2})/, '$2/$3/$1') + ')' : '';
    return '<footer class="footer-note">Subway times estimated from MTA schedules' + valid + ', not live service.<br>' +
      'Map © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors. ' +
      'Places from OpenStreetMap; restaurant counts from NYC DOHMH inspection data.' + (window.PintuPlaces.dataUpdatedHTML ? window.PintuPlaces.dataUpdatedHTML() : '') + '</footer>';
  }
  function show(html) {
    if (S.map) { S.map.remove(); S.map = null; }
    if (S.code && isDemo(S.code)) html = withDemoBanner(html);
    // A redraw replaces every node; keep focus on a heading that had it (e.g. the plan
    // card title after "Go here", or the page title after "Change plan").
    var ae = document.activeElement, inApp = ae && $app.contains(ae);
    var keepId = inApp && ae.id, keepH1 = inApp && ae.matches('main h1');
    $app.innerHTML = html;
    var n = keepId ? document.getElementById(keepId) : keepH1 ? $app.querySelector('main h1') : null;
    if (n && n !== document.activeElement) { if (keepH1) n.tabIndex = -1; n.focus({ preventScroll: true }); }
  }
  // Every demo-room screen says so, right under its top bar.
  function withDemoBanner(html) {
    var banner = '<div class="demo-banner" role="note"><span>Demo · stays on this phone</span>' +
      '<a href="#/meet">Start a real meetup</a></div>';
    var i = html.indexOf('</header>');
    if (i >= 0) return html.slice(0, i + 9) + banner + html.slice(i + 9);
    return html.replace('<main class="screen">', '<main class="screen">' + banner);
  }
  function isTyping() {
    var a = document.activeElement;
    // A focused search result counts too: moving from the box to its results
    // must not redraw the card and wipe them.
    return !!a && $app.contains(a) && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || !!a.closest('.results-box'));
  }
  function isBusy() { return isTyping() || throwing || !!(drag && drag.moved); }

  // ------------------------------------------------------------ home
  function renderHome() {
    document.title = 'OurStop — the fair place to meet in NYC';
    show('<main class="screen has-tabs"><div class="content home">' +
      '<div class="home-top"><div class="home-left">' +
      '<section class="hero" aria-labelledby="heroTitle">' +
        '<p class="wordmark">OurStop</p>' +
        '<h1 id="heroTitle" class="hero-title">The fair place to meet in NYC</h1>' +
        '<p class="hero-sub">Drop where everyone\'s coming from. OurStop finds the subway stop where nobody\'s trip is long, then helps you pick a spot and split the bill.</p>' +
        '<div class="hero-actions">' +
          '<a class="btn btn-primary hero-cta" href="#/meet">Start a meetup' + icon('arrow', 'sm') + '</a>' +
          '<a class="demo-link" href="#/demo">Try a demo — no friends needed</a>' +
        '</div>' +
        homeFactsHTML() +
        '<ol class="hero-steps" aria-label="How it works">' +
          heroStep('blue', 'route', 'Fair stop') + heroStep('coral', 'food', 'Pick a spot') + heroStep('pink', 'dollar', 'Split the bill') +
        '</ol>' +
      '</section>' +
      (isWide() ? '' : homeDemoCardHTML()) +
      '<form class="panel join-card" id="joinForm" aria-labelledby="joinTitle">' +
        '<div class="head"><span class="tile gold">' + icon('ticket') + '</span>' +
          '<div><h2 class="heading-sm" id="joinTitle">Got a link or code from a friend?</h2>' +
          '<p>We\'ll ask your name inside the room.</p></div></div>' +
        '<div class="join-fields">' +
          '<div class="input-row grow"><label class="grow" style="display:block"><span class="sr">Room code</span>' +
            '<input class="input code num" name="code" maxlength="14" placeholder="Room code" autocapitalize="characters" autocomplete="off" spellcheck="false"></label>' +
          '<button class="btn btn-primary" type="submit">Join</button></div>' +
        '</div>' +
      '</form>' +
      '<p class="home-tools-note caption">Splitting a trip without meeting up, or deciding who pays? <a href="#/trips">Tools in Trips' + icon('arrow', 'sm') + '</a></p>' +
      '</div>' + (isWide() ? homeMockHTML() : '') + '</div>' +
      '<div class="home-foot"><nav class="legal" aria-label="OurStop pages">' +
        '<a href="#/privacy">Privacy</a><a href="#/terms">Terms</a><a href="#/contact">Contact</a>' +
      '</nav>' + footerHTML() + '</div>' +
      '</div>' + tabbar('home') + '</main>');
    startHomeVideo();
  }
  // Wide screens only (CSS hides both below 1024px): facts row and a static phone
  // mock of the spots screen. Numbers come from the loaded data, not hard-coded.
  var homeMeta = null;
  function homeFactsHTML() {
    var places = homeMeta && homeMeta.places ? Math.floor(homeMeta.places / 1000).toLocaleString('en-US') + ',000+' : '17,000+';
    if (!homeMeta) {
      fetch('data/meta.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (m) {
        if (!m || !m.places) return;
        homeMeta = m;
        var el = document.getElementById('factPlaces');
        if (el) el.textContent = Math.floor(m.places / 1000).toLocaleString('en-US') + ',000+';
      }).catch(function () {});
    }
    var stations = subway && subway.stations ? subway.stations.length : 496;
    function fact(big, small, id) {
      return '<li><span class="big num"' + (id ? ' id="' + id + '"' : '') + '>' + esc(big) + '</span><span class="small">' + esc(small) + '</span></li>';
    }
    return '<ul class="home-facts" aria-label="About the data">' +
      fact(places, 'places from NYC health inspections', 'factPlaces') +
      fact(String(stations), 'subway stations, real MTA schedules') +
      fact('No accounts', 'and no tracking') +
      '</ul>';
  }
  // A 30-second silent promo loop of the real demo (starting points -> fair stop ->
  // swipe -> match -> Go here), recorded from #/demo. Same phone frame on wide
  // screens and, smaller, under the hero on phones. Reduced motion: poster only.
  function homeMockHTML() {
    // The promo film draws its own phone and headlines, so the page adds no frame around it.
    return '<figure class="home-mock"><figcaption class="mock-label">How it works <span>· 30 sec</span></figcaption><div class="mock-phone" role="button" tabindex="0" aria-label="Watch the demo larger">' +
      '<video class="mock-video" src="img/promo-720.mp4" poster="img/promo-poster.jpg" muted loop playsinline autoplay preload="metadata" ' +
        'aria-label="OurStop in 30 seconds: friends add where they\'re coming from, OurStop picks the fair subway stop, everyone swipes, it\'s a match, and the plan is locked in"></video>' +
      '<span class="mock-zoom" aria-hidden="true">' + icon('arrow', 'sm') + 'Watch larger</span>' +
      '</div></figure>';
  }
  // Tap the Home video to watch it big (the phone in the film is small on a laptop screen).
  function openVideoModal() {
    if (document.querySelector('.video-modal')) return;
    var m = document.createElement('div');
    m.className = 'video-modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true'); m.setAttribute('aria-label', 'OurStop demo');
    m.innerHTML = '<video src="img/promo.mp4" muted playsinline autoplay loop controls></video>' +
      '<button class="video-modal-x" type="button" aria-label="Close">\u00d7</button>';
    var prev = document.activeElement;
    function close() { document.removeEventListener('keydown', onKey); m.remove(); if (prev && prev.focus) prev.focus(); }
    function onKey(e) { if (e.key === 'Escape') close(); }
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.video-modal-x')) close(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(m);
    var home = $app.querySelector('.mock-video');
    if (home && home.currentTime) m.querySelector('video').currentTime = home.currentTime;   // carry on where the small one was
    m.querySelector('.video-modal-x').focus();
  }
  // Phones get a story-style preview card in the first screen instead of a tall video below it.
  function isWide() { return !!(window.matchMedia && window.matchMedia('(min-width: 1024px)').matches); }
  function homeDemoCardHTML() {
    return '<section class="panel demo-card" aria-labelledby="demoCardTitle">' +
      '<div class="demo-thumb" role="button" tabindex="0" aria-label="Watch the 30-second tour">' +
        // A still frame only: the 2.8 MB film loads when they tap to watch, not on every phone visit.
        '<img class="demo-thumb-img" src="img/promo-thumb.jpg" alt="" width="84" height="112" decoding="async">' +
        '<span class="demo-play" aria-hidden="true"></span></div>' +
      '<div class="demo-txt"><h2 class="heading-md" id="demoCardTitle">How it works</h2>' +
        '<p>A 30-second tour, from link to locked-in plan.</p>' +
        '<div class="demo-acts"><button class="btn btn-primary demo-watch" type="button">' +
          '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg>Watch</button>' +
          '<a class="demo-try" href="#/demo">Try the demo</a></div></div>' +
      '</section>';
  }
  if (window.matchMedia) {
    var wideMq = window.matchMedia('(min-width: 1024px)');
    var onWide = function () { if ((location.hash || '#/') === '#/' && $app.querySelector('.content.home')) renderHome(); };
    if (wideMq.addEventListener) wideMq.addEventListener('change', onWide); else if (wideMq.addListener) wideMq.addListener(onWide);
  }
  function startHomeVideo() {
    var watch = $app.querySelector('.demo-watch');
    if (watch) watch.addEventListener('click', openVideoModal);
    // Phone card: the thumb is a still image, so only the tap/keyboard wiring applies.
    var thumb = $app.querySelector('.demo-thumb');
    if (thumb) {
      thumb.addEventListener('click', openVideoModal);
      thumb.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openVideoModal(); } });
    }
    var v = $app.querySelector('.mock-video');
    if (!v) return;
    var box = v.parentNode;
    box.addEventListener('click', openVideoModal);
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openVideoModal(); } });
    if (reducedMotion()) { v.removeAttribute('autoplay'); v.pause(); v.controls = true; return; }
    var pr = v.play && v.play();
    if (pr && pr.catch) pr.catch(function () { v.controls = true; });   // autoplay blocked: let them tap play
  }
  function heroStep(tone, ico, label) {
    return '<li><span class="tile ' + tone + ' sm">' + icon(ico) + '</span><span>' + esc(label) + '</span></li>';
  }
  function toolCard(href, tone, ico, title, sub) {
    return '<a class="card-link tool-card" href="' + href + '">' +
      '<span class="tile ' + tone + '">' + icon(ico) + '</span>' +
      '<span class="txt"><span class="t">' + esc(title) + '</span><span class="s">' + esc(sub) + '</span></span>' +
      '<span class="go">' + icon('arrow', 'sm') + '</span></a>';
  }

  // Typed or pasted codes: drop spaces and dashes ("VRY CPE", "vry-cpe" -> VRYCPE).
  function cleanCode(text) { return String(text || '').replace(/[\s\-\u2013\u2014]+/g, '').toUpperCase(); }
  function handleJoinHome(form) {
    var code = cleanCode(form.code.value);
    if (!/^[A-Z0-9]{6,10}$/.test(code)) { toast('Room codes are 6 to 10 letters and numbers.'); return; }
    location.hash = '#/r/' + code;
  }

  // ------------------------------------------------------------ info pages: privacy, terms, contact
  // Plain text pages. Static copy only; nothing here reads or sends room data.
  var LAST_UPDATED = 'November 30, 2026';
  function infoScreen(title, body) {
    document.title = title + ' · OurStop';
    show('<main class="screen">' + topbar(title, '#/') +
      '<div class="content info-page">' + body + '</div></main>');
  }
  function infoCard(heading, html) {
    return '<section class="panel info-card"><h2 class="heading-md">' + heading + '</h2>' + html + '</section>';
  }
  function infoList(items) {
    return '<ul class="info-list">' + items.map(function (x) { return '<li>' + x + '</li>'; }).join('') + '</ul>';
  }
  function updatedLine() { return '<p class="caption info-updated">Last updated: ' + LAST_UPDATED + '</p>'; }
  function infoLinks() {
    return '<div class="info-actions"><a class="btn btn-outline" href="#/privacy">Privacy</a>' +
      '<a class="btn btn-outline" href="#/terms">Terms</a></div>';
  }

  function renderPrivacy() {
    infoScreen('Privacy', updatedLine() +
      infoCard('The short version',
        '<p>OurStop has no accounts and no sign-in. It keeps what a group types into a meetup or ledger room, so the room works for everyone in it. Anyone with the room code can open that room.</p>') +
      infoCard('Who runs this',
        '<p>OurStop is an independent student project based in New York; contact: the address on the <a href="#/contact">Contact page</a>.</p>') +
      infoCard('What a room stores',
        '<p>A room holds only what the group adds while planning:</p>' +
        infoList([
          'The room name, such as a trip name or "Mia\'s meetup".',
          'Each person\'s name, as typed (usually a first name).',
          'Starting points: the address or station label. From Locate, OurStop keeps coordinates rounded to about 1 metre, plus the nearest subway station\'s name.',
          'An optional Venmo handle for each person.',
          'The meetup time and the chosen meeting stop.',
          'Food votes, with each place\'s name, cuisine, hours and website as they were when voted on.',
          'Ledger expenses: title, amount, who paid, who shares it, tax and tip settings, and which payments are marked paid.',
        ]) +
        '<p>With real-time sharing on, rooms are stored in a Supabase database hosted in the US. Anyone with a room code can read and change that room. Without the code, a room can\'t be read. Treat a room as something you share, not a private place.</p>' +
        '<p>If this copy of OurStop runs in local mode, rooms exist only in this browser. Other phones can\'t see them, and clearing this site\'s data deletes them.</p>') +
      infoCard('What stays on your phone',
        '<p>These are saved in your browser\'s local storage and never leave the phone:</p>' +
        infoList([
          'Your name, so it fills in next time.',
          'Which person you are in each room you have joined.',
          'My trips: the rooms you have opened, with their names and when you last opened them.',
          'Spinner: the names on the wheel and the question you typed.',
        ]) +
        '<p>Backup &amp; restore writes My trips to a file only when you download it.</p>') +
      infoCard('Your location',
        '<p>OurStop reads your location only when you tap Locate, and only once. It never tracks where you are or keeps a history. The position is saved as that person\'s starting point, so people in the room can see it on the map.</p>') +
      infoCard('Services OurStop contacts',
        infoList([
          '<b>Address search:</b> the text you type goes to OpenStreetMap\'s Nominatim search service.',
          '<b>Nearby places:</b> come from NYC health inspection data, with hours and websites from OpenStreetMap, built into OurStop, so nothing is sent. Only if that is missing for a stop does OurStop ask OpenStreetMap\'s Overpass service, sending the stop\'s location, not yours.',
          '<b>Map tiles:</b> from OpenStreetMap\'s tile servers, or Esri\'s if OpenStreetMap can\'t be reached. They see which map area you view.',
          '<b>Font:</b> IBM Plex Sans, from Google Fonts.',
          (googlePhotosOn()
            ? '<b>Place photos:</b> most cards show a photo the restaurant published on its own website (or on OpenStreetMap / Wikimedia). OurStop copies it once a month, checks it with an automatic content filter, and serves a small copy from this site, so your phone never contacts the restaurant\'s website. Some other cards show a photo from Google Maps, looked up by OurStop\'s server from the place\'s name and location (nothing about you is sent); your phone loads that picture from Google, which can see your IP address.'
            : '<b>Place photos:</b> cards show a photo the restaurant published on its own website (or on OpenStreetMap / Wikimedia). OurStop copies it once a month, checks it with an automatic content filter, and serves a small copy from this site, so your phone never contacts the restaurant\'s website. Places without a photo show a drawing instead.'),
          '<b>Links:</b> booking sites, restaurant websites, Google Maps and Venmo open only when you tap them. Venmo links include the room name as the payment note. Those sites have their own privacy policies.',
        ]) +
        '<p>When you share a room link, chat apps can show a preview with the room name, the host\'s first name and how many people joined — never anyone\'s starting point.</p>') +
      infoCard('Ads, analytics and cookies',
        '<p>OurStop has no ads, no analytics and no tracking scripts, and it sets no cookies. Like any website, your hosting provider may keep standard server logs, such as IP addresses.</p>') +
      infoCard('Deleting your data',
        infoList([
          '<b>A person:</b> tap × next to their name. Their starting point and food votes go with them.',
          '<b>An expense:</b> open it and tap Delete.',
          '<b>My trips:</b> OurStop has no button to clear this list yet. Clearing this site\'s data in your browser settings removes My trips, your name and everything else saved on this phone.',
          '<b>A whole room:</b> the person who made a room can delete it for everyone from Room settings (the organizer link keeps that power on their phone). Rooms made before that, and rooms opened on another phone without the organizer link, have no delete button: remove their people and expenses instead, which also removes their starting points, votes and ledger entries.',
        ])) +
      infoCard('Not for children under 13',
        '<p>OurStop is not meant for children under 13, and we don\'t knowingly collect information from them. If you think a child has added information to a room, ask the room to remove it or tell us via the Contact page.</p>') +
      infoCard('What not to put in a room',
        '<p>Rooms are for planning meetups and splitting bills. Don\'t add passwords, bank details, health information or anything you wouldn\'t share in a group chat.</p>') +
      infoCard('Changes',
        '<p>We may update this page. The date at the top shows the latest version.</p>') +
      infoLinks());
  }

  function renderTerms() {
    infoScreen('Terms', updatedLine() +
      infoCard('Using OurStop',
        '<p>OurStop is a free tool for finding a fair meetup spot, choosing food and splitting bills. By using it you agree to these terms. If you don\'t agree, please don\'t use it.</p>' +
        '<p>OurStop is an independent student project based in New York. You can reach us at the address on the <a href="#/contact">Contact page</a>.</p>') +
      infoCard('The service as it is',
        '<p>OurStop is provided free of charge and "as is", without warranties of any kind. We may change, pause or stop it at any time. To the extent the law allows, we are not responsible for losses from using it, including missed trains, wrong information or disagreements about money.</p>') +
      infoCard('Subway times are estimates',
        '<p>Travel times are based on MTA schedules, not live service, and don\'t reflect delays, closures or planned work. Always check the MTA before you go.</p>') +
      infoCard('Restaurant information',
        '<p>Hours, cuisine and website details come from OpenStreetMap and NYC Open Data. They may be out of date or wrong, so check with the place before you go.</p>') +
      infoCard('Bars, clubs and age rules',
        '<p>Bars and clubs are shown with a 21+ tag. You\'re responsible for age rules: check the venue\'s policy and bring ID.</p>') +
      infoCard('Money',
        '<p>Ledger totals and who-pays-whom are there to help you add things up. People settle up with each other themselves. OurStop never holds, moves or handles money. A Venmo link only opens Venmo with the amount and note filled in, and you confirm the payment there.</p>') +
      infoCard('Rooms and what you add',
        '<p>Anyone with a room code can view and edit that room, so share codes only with people you\'re planning with. Don\'t put sensitive or illegal content in a room. You are responsible for what you add.</p>') +
      infoCard('Not affiliated',
        '<p>OurStop is not affiliated with, endorsed by or sponsored by the MTA, the City of New York, OpenStreetMap, OpenTable, Resy or Venmo. Their names appear only to describe links and data sources.</p>') +
      infoCard('Data credits',
        infoList([
          'Subway schedules: MTA GTFS.',
          '© OpenStreetMap contributors (ODbL).',
          'Map tiles: © OpenStreetMap contributors; backup tiles © Esri.',
          'Restaurant inspection data: NYC DOHMH, via NYC Open Data.',
        ])) +
      infoCard('Governing law',
        '<p>These terms are governed by the laws of the State of New York.</p>') +
      infoCard('Changes',
        '<p>We may update these terms. The date at the top shows the latest version.</p>') +
      infoLinks());
  }

  // A usable address only: anything else counts as not set.
  function contactEmail() {
    var e = String(CFG.CONTACT_EMAIL || '').trim();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : '';
  }
  function renderContact() {
    var addr = contactEmail();
    var reach = addr
      ? '<a class="btn btn-primary btn-lg btn-block" href="mailto:' + esc(addr) + '?subject=' + encodeURIComponent('OurStop feedback') + '">Email us</a>' +
        '<p class="caption info-address num">' + esc(addr) + '</p>'
      : '<p class="info-soon">Contact details coming soon.</p>';
    infoScreen('Contact',
      infoCard('Get in touch',
        '<p>Questions, bugs or ideas are all welcome.</p>' + reach) +
      infoCard('What\'s helpful to include',
        infoList([
          'What you were doing, and what you expected to happen.',
          'The room code, if the problem is with a room.',
          'Your phone and browser, such as iPhone with Safari.',
        ])) +
      infoCard('Privacy and terms',
        '<p>How OurStop handles your data, and the rules for using it.</p>' + infoLinks()));
  }

  // ------------------------------------------------------------ trips
  function dayStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function renderTrips() {
    document.title = 'My trips · OurStop';
    var all = loadTrips(), f = S.tripFilter;
    var list = all.filter(function (t) { return f === 'all' || t.kind === (f === 'ledgers' ? 'ledger' : 'meetup'); });
    var weekAgo = dayStart(Date.now()) - 6 * 864e5;
    var recent = list.filter(function (t) { return t.lastOpened >= weekAgo; });
    var earlier = list.filter(function (t) { return t.lastOpened < weekAgo; });

    function row(t) {
      var ledger = t.kind === 'ledger';
      var card = '<a class="card-link trip-card" href="#/r/' + esc(t.code) + (ledger ? '/ledger' : '') + '" data-trip="' + esc(t.code) + '">' +
        '<span class="tile ' + (ledger ? 'pink' : 'blue') + '">' + icon(ledger ? 'receipt' : 'pin') + '</span>' +
        tripStatusHTML(t) + '</a>';
      if (ledger) return card;
      return '<div class="trip-item">' + card +
        '<button class="btn btn-outline btn-block trip-again" type="button" data-act="meet-again" data-code="' + esc(t.code) + '">Meet again</button></div>';
    }
    var body = '';
    if (!all.length) {
      body = '<div class="trip-empty"><p>No trips yet. Start a meetup or a ledger and it will show up here.</p>' +
        '<a class="btn btn-primary" href="#/meet">Find a fair meetup</a></div>';
    } else if (!list.length) {
      body = '<div class="empty">Nothing here for this filter.</div>';
    } else {
      if (recent.length) body += '<h2 class="section-label">This week</h2><div class="trip-list">' + recent.map(row).join('') + '</div>';
      if (earlier.length) body += '<h2 class="section-label">Earlier</h2><div class="trip-list">' + earlier.map(row).join('') + '</div>';
    }
    var chip = function (key, label) {
      return '<button class="chip" type="button" data-act="trip-filter" data-f="' + key + '" aria-pressed="' + (f === key) + '">' + label + '</button>';
    };
    show('<main class="screen has-tabs"><div class="content">' +
      '<h1 class="screen-title" style="text-align:center;font-size:19px">My trips</h1>' +
      '<div class="chip-row" role="group" aria-label="Filter trips">' + chip('all', 'All') + chip('meetups', 'Meetups') + chip('ledgers', 'Ledgers') + '</div>' +
      body +
      '<h2 class="section-label">Tools</h2>' +
      '<div class="home-tools">' +
      toolCard('#/ledger', 'pink', 'dollar', 'New trip ledger', 'Split costs on a trip \u2014 no meetup needed') +
      toolCard('#/spin', 'coral', 'spin', 'Who pays \u00b7 Spinner', 'Whose round is it?') +
      '</div>' +
      '<div class="home-backup"><button type="button" class="btn btn-ghost" data-act="backup">Backup &amp; restore</button>' +
        '<span class="caption">Move your trips to another phone.</span></div>' +
      '</div>' + tabbar('trips') + '</main>');
    // Rows show the status saved last time at once, then catch up as each room loads
    // (someone else may have added an expense or matched a place since).
    list.forEach(function (t) {
      storeFor(t.code).load(t.code).then(function (d) {
        var fresh = d && noteTripSummary(t.code, d, getMe(t.code));
        var el = fresh && S.route === 'trips' && document.querySelector('[data-trip="' + t.code + '"]');
        if (el) el.querySelector('.trip-status').outerHTML = tripStatusHTML(fresh);
      }).catch(function () {});
    });
  }
  // Name, one status line and a badge: "Matched: Lucali" / "You owe $38.66" / "Settled".
  function tripStatusHTML(t) {
    var st = Split.tripStatus(t.sum, t.kind);
    var last = Split.lastPlanLabel(t.lastPlan);
    return '<span class="trip-status"><span class="txt"><span class="t">' + esc(t.name) + '</span>' +
      (last ? '<span class="s last-plan">' + esc(last) + '</span>' : '') +
      '<span class="s">' + esc(st.sub) + ' · room <span class="num">' + esc(t.code) + '</span></span></span>' +
      (st.pill ? '<span class="pill ' + st.tone + '" title="' + esc(st.pill) + '">' + esc(st.pill) + '</span>' : '') + '</span>';
  }


  // Meet again: a new room with the same name and people (their names and starting points), and
  // this browser stays the same person. The old room is read first; if it is gone, the names
  // saved on the trip are used. A failed read stops here rather than making a half-empty room.
  var meetingAgain = false;
  async function meetAgain(oldCode) {
    if (meetingAgain || isDemo(oldCode)) return;
    var trip = loadTrips().filter(function (t) { return t.code === oldCode; })[0];
    if (!trip) return;
    meetingAgain = true;
    try {
      var old = await store.load(oldCode);
      var meId = getMe(oldCode), meRow = old && meId ? old.people.filter(function (p) { return p.id === meId; })[0] : null;
      var myName = meRow ? meRow.name : savedName();
      if (!myName) { toast('Join the meetup first, then try again.'); return; }
      var roster = old
        ? old.people.map(function (p) { return { name: p.name, origin: p.origin || null, venmo: p.venmo || null, self: p === meRow }; })
        : (trip.people || []).map(function (p) { return { name: p.name, origin: p.origin || null, venmo: null, self: false }; });
      if (!roster.some(function (p) { return p.self; })) roster.unshift({ name: myName, origin: null, venmo: null, self: true });
      var admin = window.PintuStore.newAdminToken();
      var code = await store.createRoom((old && old.room.name) || trip.name || (myName + '’s meetup'), admin);
      lsSet(adminKey(code), admin);
      var me = null;
      for (var i = 0; i < roster.length; i++) {
        var r = roster[i], row = await store.addPerson(code, { name: r.name, origin: r.origin, venmo: r.venmo });
        if (r.self) me = row;
      }
      setMe(code, me.id);
      await store.updateRoom(code, { bill: { hostId: me.id } });
      toast('New meetup with the same group');
      location.hash = '#/r/' + code;
    } catch (err) { fail(err); }
    finally { meetingAgain = false; }
  }

  // ------------------------------------------------------------ meetup room: create / join
  function renderMeet() {
    document.title = 'Find the middle · OurStop';
    show('<main class="screen">' + topbar('Find the middle', '#/') +
      '<div class="content">' +
      '<section class="panel room-create" aria-labelledby="mtTitle">' +
        '<div class="header-line"><span class="tile green lg">' + icon('people') + '</span>' +
          '<div class="head-txt"><h2 class="heading-md" id="mtTitle">Meetup room</h2>' +
          '<p>Create a room and share the link — friends add where they\'re coming from.</p></div></div>' +
        '<form class="stack" id="createForm">' +
          '<label class="name-field"><span class="sr">Your name</span>' +
            icon('person', 'sm') +
            '<input name="me" maxlength="40" placeholder="Your name" autocomplete="given-name" required value="' + esc(savedName()) + '"></label>' +
          '<button class="btn btn-mid btn-lg btn-block" type="submit">+ Create room</button>' +
        '</form>' +
        '<form class="input-row" id="joinRoomForm">' +
          '<label class="grow" style="display:block"><span class="sr">Room code</span>' +
            '<input class="input code num" name="code" maxlength="14" placeholder="Room code" autocapitalize="characters" autocomplete="off" spellcheck="false"></label>' +
          '<button class="btn btn-outline" type="submit">Join room</button>' +
        '</form>' +
      '</section>' +
      '</div></main>');
  }

  async function createRoomFromForm(form) {
    var name = form.me.value.trim();
    if (!name) { form.me.focus(); return; }
    lsSet('pintu_name', name);
    var btn = form.querySelector('button'); btn.disabled = true;
    try {
      var admin = window.PintuStore.newAdminToken();
      var code = await store.createRoom(name + '’s meetup', admin);
      lsSet(adminKey(code), admin);
      var me = await store.addPerson(code, { name: name });
      setMe(code, me.id);
      // The host is kept in the bill jsonb (no extra column); without `kind` it is not a ledger yet.
      await store.updateRoom(code, { bill: { hostId: me.id } });
      location.hash = '#/r/' + code;
    } catch (err) { fail(err); btn.disabled = false; }
  }

  // ------------------------------------------------------------ demo room (#/demo)
  // A local-only meetup with three made-up friends, so one person can try every step.
  // Made once per browser (code in pintu_demo_code) and reused after that.
  var DEMO_FRIENDS = [['Maya', 'L17'], ['Jun', '123'], ['Leo', 'R01']];
  var DEMO_YOU = 'A41';   // Jay St-MetroTech
  function stationOrigin(id) {
    var st = subway.stations[stationIdx[id]];
    if (!st) return null;
    var lines = st.routes.map(function (r) { return subway.routes[r].label; }).join(' ');
    return { label: st.name + (lines ? ' (' + lines + ')' : ''), station: st.id };   // same shape as a picked station
  }
  async function startDemo() {
    show('<main class="screen"><div class="boot">Setting up a demo room…</div></main>');
    try {
      var code = lsGet(DEMO_KEY);
      var d = code ? await localStore.load(code) : null;
      if (!d || !getMe(code)) {
        code = await localStore.createRoom('Demo meetup', null);   // demo rooms have no organizer token
        lsSet(DEMO_KEY, code);
        var me = await localStore.addPerson(code, { name: savedName() || 'You', origin: stationOrigin(DEMO_YOU) });
        setMe(code, me.id);
        var ids = { you: me.id };
        for (var i = 0; i < DEMO_FRIENDS.length; i++) {
          var row = await localStore.addPerson(code, { name: DEMO_FRIENDS[i][0], origin: stationOrigin(DEMO_FRIENDS[i][1]) });
          ids[DEMO_FRIENDS[i][0]] = row.id;
        }
        var all4 = [ids.you, ids.Maya, ids.Jun, ids.Leo];
        await localStore.updateRoom(code, {
          demo: true, meet_time: null, demoFriends: [ids.Maya, ids.Jun, ids.Leo],
          bill: { kind: 'ledger', origin: 'meetup', paid: {}, expenses: [
            { id: 'demo-dinner', title: 'Dinner', cents: 12840, payerId: ids.Jun, among: all4, taxTip: true, tipPct: 20 },
            { id: 'demo-drinks', title: 'Drinks', cents: 8274, payerId: ids.you, among: [ids.you, ids.Jun, ids.Leo], taxTip: false, tipPct: 20 },
            { id: 'demo-cab', title: 'Cab', cents: 1900, payerId: ids.Maya, among: [ids.Maya, ids.Leo], taxTip: false, tipPct: 20 },
          ] },
        });
      }
      if (S.route === 'demo') location.replace('#/r/' + code + '/spots');
    } catch (err) { fail(err); }
  }

  // ------------------------------------------------------------ room: load and route
  function renderNotFound(code) {
    show('<main class="screen">' + topbar('Room not found', '#/meet') +
      '<div class="content"><div class="panel"><p>We couldn\'t find a meetup with code <b class="num">' + esc(code) + '</b>.</p>' +
      (store.mode === 'local' ? '<p class="small muted">This copy of OurStop is running in local mode, so rooms only exist in the browser that made them.</p>' : '') +
      '<a class="btn btn-primary" href="#/meet">Start a new meetup</a></div></div></main>');
  }

  // The load itself failed (server unreachable, offline): not the same as "no such room".
  function renderUnreachable(code, r) {
    show('<main class="screen">' + topbar('Can\'t reach the server', '#/') +
      '<div class="content"><div class="panel" role="alert"><p>We couldn\'t reach the server to open meetup <b class="num">' + esc(code) + '</b>.</p>' +
      '<p class="small muted">Check your connection, then try again.</p>' +
      '<button class="btn btn-primary" type="button" id="retryRoom">Retry</button></div></div></main>');
    var btn = document.getElementById('retryRoom');
    if (btn) btn.addEventListener('click', function () {
      if (S.code === code && !S.data) routeRoom(r);
    });
  }

  async function routeRoom(r) {
    var code = r.code;
    if (S.code !== code) { leaveRoom(); S.code = code; S.ledgerTab = null; }
    S.route = r.name;
    if (!S.data) {
      if (r.name === 'spots' || r.name === 'food') show(skeletonScreen(r.name));
      else show('<main class="screen"><div class="boot">Opening ' + esc(code) + '…</div></main>');
      var loadErr = null;
      try { S.data = await storeFor(code).load(code); } catch (err) { loadErr = err; console.error(err); }
      if (S.code !== code) return;   // the user has moved on
      if (loadErr) return renderUnreachable(code, r);
      if (!S.data) return renderNotFound(code);
      S.unsub = storeFor(code).subscribe(code, refresh);
      seedSeenMatches();
      S.planSeen[code] = planStamp(currentPlan());   // a plan already locked when we open isn't news
    }
    S.me = meFor(code);
    if (r.name === 'where' && isLedgerRoom()) { location.replace('#/r/' + code + '/ledger'); return; }
    if (!isDemo(code)) rememberTrip(code, S.data.room.name, isLedgerRoom() ? 'ledger' : 'meetup');   // demos stay out of My trips
    render();
    refresh();
  }

  function meFor(code) {
    var me = getMe(code);
    return me && peopleList().some(function (p) { return p.id === me; }) ? me : null;
  }

  var refreshing = false, refreshAgain = false;
  async function refresh() {
    if (!S.code) return;
    if (refreshing) { refreshAgain = true; return; }
    refreshing = true;
    var code = S.code;
    try {
      var d = await storeFor(code).load(code);
      if (d && S.code === code) { S.data = d; S.me = meFor(code) || S.me; render(); noticePlan(); }
    } catch (err) { console.warn(err); }
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; refresh(); }
  }

  // Catch up when the phone wakes up or the network comes back: realtime
  // events sent while the tab was asleep or offline never arrive. Debounced so
  // a burst (visible + online together) is one reload. A room that failed to
  // open (Retry screen) is retried too.
  var wakeTimer = 0;
  function onWake() {
    clearTimeout(wakeTimer);
    wakeTimer = setTimeout(function () {
      if (!S.code || document.visibilityState === 'hidden') return;
      if (S.data) refresh();
      else if (document.getElementById('retryRoom')) route();
    }, 400);
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') onWake(); });
  window.addEventListener('online', onWake);

  // Redraw the current room screen. Waits while someone is typing or swiping
  // so a remote change never wipes out what they are doing.
  function render() {
    if (!S.data || !S.code) return;
    if (isBusy()) { S.dirty = true; return; }
    if (S.route !== 'food') S.filtersOpen = false;   // the sheet belongs to the Pick a spot screen
    if (S.route !== 'food') S.planPeek = false;      // "See other places" lasts while on that screen
    S.dirty = false;
    noteTripSummary(S.code, S.data, S.me);   // keeps the My trips status current
    var R = {
      where: renderWhere, spots: renderSpots, food: renderFood, share: renderShare, ledger: renderLedger,
      settings: renderSettings,
    }[S.route];
    if (R) R();
    // The lock sheet sits over whichever screen opened it.
    if (S.lock) {
      if (S.lock.code !== S.code) S.lock = null;
      else $app.insertAdjacentHTML('beforeend', lockSheetHTML());
    }
    if (S.lockFocus) {
      var lf = $app.querySelector(S.lockFocus) || $app.querySelector('.plan-card h2, main h1, .venue-card');
      S.lockFocus = null;
      if (lf) { if (/^H[12]$/.test(lf.tagName)) lf.tabIndex = -1; lf.focus({ preventScroll: true }); }
    }
  }
  function flush() { if (S.dirty && !isBusy()) render(); }
  $app.addEventListener('focusout', function () { setTimeout(flush, 0); });
  // A place photo that fails to load (moved, hotlink-blocked) shows the cuisine panel instead.
  $app.addEventListener('error', function (e) {
    var img = e.target;
    if (img && img.classList && img.classList.contains('venue-photo')) {
      var art = img.parentNode;
      if (art) {
        art.classList.remove('has-photo');
        var credit = art.querySelector('.photo-credit');
        if (credit) credit.remove();
      }
      img.remove();
    }
  }, true);

  function roomHeaderRight() {
    return '<a class="room-pill num" href="#/r/' + esc(S.code) + '/room" aria-label="Room code ' + esc(S.code) + ', share the room">' + esc(S.code) + '</a>';
  }
  function roomHeaderBack(parent) { return '#/r/' + S.code + (parent || ''); }

  // ------------------------------------------------------------ 1 where everyone starts
  function whenLabel(t) {
    if (t.isNow) return 'now';
    return DAY_NAMES[t.dow] + ' ' + clock(t.time);
  }
  // "Sat, Nov 14 · 8:00 PM" for the Leaving pill.
  function fullWhen(t) {
    var d = new Date(t.date + 'T00:00:00Z');
    return DAY_NAMES[t.dow] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate() + ' · ' + clock(t.time);
  }
  function clock(hhmm) {
    var hm = hhmm.split(':'), h = +hm[0], ap = h >= 12 ? 'PM' : 'AM';
    return ((h % 12) || 12) + ':' + hm[1] + ' ' + ap;
  }
  var DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function renderWhere() {
    var t = hangoutTime(), people = peopleList(), me = S.me;
    var addingFriend = S.addingFriend;
    var invitee = !me && people.length > 0;   // opened the invite link, hasn't said who they are yet
    var open = whereOpenId(), ready = people.filter(function (p) { return toSubwayOrigin(p.origin); }).length;
    var html = '<main class="screen">' + topbar('Find the middle', '#/meet', roomHeaderRight()) +
      '<div class="content where-v2">' +
      (invitee ? inviteeHeaderHTML() : inviteeNextHTML()) +
      '<div class="where-map">' +
        '<div id="map" role="region" aria-label="Map of everyone\'s starting points"></div>' +
        (invitee ? '' : '<button type="button" class="where-invite" data-act="invite">' + icon('share', 'sm') + 'Invite</button>') +
      '</div>' +
      '<section class="where-sheet" aria-labelledby="whereTitle">' +
        '<div class="ws-grab" aria-hidden="true"></div>' +
        '<div class="ws-head">' +
          '<h2 class="ws-title" id="whereTitle">Who\'s coming <span class="ws-count num">' + people.length + '</span></h2>' +
          '<button type="button" class="ws-leave num" data-act="sheet-when" aria-expanded="' + !!S.sheetWhen + '" aria-controls="sheetWhen">' +
            esc(t.isNow ? 'Leaving now' : 'Leaving ' + whenLabel(t)) + ' <span aria-hidden="true">▾</span></button>' +
        '</div>' +
        '<p class="ws-sub">We\'ll find the subway stop where nobody\'s trip is long.</p>' +
        (S.sheetWhen ? whenBarHTML(t) : '') +
        (!people.length ? '<div class="empty">Nobody yet. Add yourself first.</div>' : '') +
        people.map(function (p, i) { return personRowHTML(p, i, open === p.id); }).join('') +
        (me || invitee ? '' : joinAsHTML()) +
        (addingFriend
          ? '<form class="add-friend-form" id="addFriendForm"><label class="grow" style="display:block"><span class="sr">Friend\'s name</span>' +
            '<input class="input" name="name" maxlength="40" placeholder="Friend\'s name" autocomplete="off" required></label>' +
            '<button class="btn btn-primary" type="submit">Add</button></form>'
          : '<button class="btn btn-dashed btn-block add-row" type="button" data-act="add-friend">+ Add a friend</button>') +
      '</section>' +
      '<div class="ws-go">' + whereGoHTML(ready) + '</div>' +
      '</div></main>';
    show(html);
    drawWhereMap(people);
    if (addingFriend) { var f = $('#addFriendForm input'); if (f) setTimeout(function () { f.focus(); }, 0); }
    S.addingFriend = false;
    if (S.focusOrigin) {   // came from "Add where you're coming from" on the plan card, or a row opened for input
      var fpid = S.focusOrigin, card = $('[data-person="' + fpid + '"]'), inp = originInput(fpid);
      S.focusOrigin = null;
      if (card) card.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
      if (inp) inp.focus({ preventScroll: true });
    }
  }

  // Which person row is expanded: the one tapped, none (''), or by default the current user
  // while they have no starting point yet.
  function whereOpenId() {
    if (S.openPerson !== null && S.openPerson !== undefined) return S.openPerson;
    var p = S.me ? peopleList()[personIndex(S.me)] : null;
    return p && !p.origin ? S.me : '';
  }
  // The "Leaving" control that the sheet's pill shows and hides (same markup as before).
  function whenBarHTML(t) {
    return '<div class="when-bar when-row" id="sheetWhen" role="group" aria-label="When are you leaving?">' +
      '<span class="lead">' + icon('clock', 'sm') + 'Leaving</span>' +
      '<button type="button" class="chip" data-act="when-now" aria-pressed="' + t.isNow + '">Now</button>' +
      '<button type="button" class="when-pill num" data-act="when-pick" aria-expanded="' + !!S.whenOpen + '" aria-controls="whenFields">' +
        esc(t.isNow ? 'Pick a time' : fullWhen(t)) + '</button>' +
      '<div class="when-fields" id="whenFields"' + (S.whenOpen ? '' : ' hidden') + '>' +
        '<input type="date" class="input when-input num" id="whenDate" value="' + esc(t.date) + '" aria-label="Date">' +
        '<input type="time" class="input when-input num" id="whenTime" value="' + esc(t.time) + '" step="900" aria-label="Time">' +
      '</div>' +
      '<span class="caption grow" style="flex-basis:100%">' + (subway ? 'Using ' + esc(periodLabel(currentPeriod())) + ' subway service' : '') + '</span>' +
    '</div>';
  }
  // The bottom action: same destination as the old "Find meetup spots" link, disabled until two starting points.
  function whereGoHTML(ready) {
    if (ready < 2) return '<button class="btn btn-primary btn-lg btn-block ws-go-btn" type="button" disabled>Add 2+ starting points</button>';
    return '<a class="btn btn-primary btn-lg btn-block ws-go-btn" href="#/r/' + esc(S.code) + '/spots">Find fair stops · ' + ready + ' people</a>';
  }

  // Map for the room screen: every starting point in its avatar colour, fitted; Manhattan if nobody has one.
  function drawWhereMap(people) {
    var el = $('#map');
    if (!window.L || !el) return;
    var map = L.map(el, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    addBaseTiles(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    var pts = [];
    people.forEach(function (p) {
      var pt = originPoint(p.origin);
      if (!pt) return;
      pts.push(pt);
      L.marker(pt, { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
        html: '<div class="map-pin" style="background:' + SLOT_HEX[personIndex(p.id) % SLOT_HEX.length] + '">' + initial(p.name) + '</div>' }),
        title: p.name }).addTo(map);
    });
    if (pts.length) map.fitBounds(pts, { padding: [36, 36], maxZoom: 13 });
    else map.setView([40.7484, -73.9857], 11);
    S.map = map;
  }
  // [lat, lon] for a starting point: the station's position, or the picked coordinates.
  function originPoint(o) {
    if (!o) return null;
    if (o.station) { var si = stationIdx[o.station]; return si === undefined ? null : [subway.stations[si].lat, subway.stations[si].lon]; }
    return typeof o.lat === 'number' ? [o.lat, o.lon] : null;
  }

  // First thing a friend sees on the invite link: who is already in, what OurStop does,
  // the name form, a 30-second tour, and the privacy line.
  function inviteeHeaderHTML() {
    var people = peopleList(), host = people[0];
    var hostName = host ? host.name : S.data.room.name;
    var n = people.length;
    return '<section class="panel invitee inv-card" aria-labelledby="inviteeTitle">' +
      '<div class="inv-who"><div class="inv-faces">' + people.map(function (p, i) { return avatar(p, i, 'lg'); }).join('') + '</div>' +
        '<span class="inv-count">' + n + (n === 1 ? ' friend is in' : ' friends are in') + '</span></div>' +
      '<h2 class="inv-title" id="inviteeTitle">' + esc(hostName) + ' wants to find a fair place for everyone to meet.</h2>' +
      (S.data.room.meet && S.data.room.meet.name ? '<p class="inv-near">Meeting near ' + esc(S.data.room.meet.name) + '</p>' : '') +
      '<p class="inv-lead">Add where you\'re coming from. OurStop picks the subway stop where nobody\'s trip is long. No sign-up, takes 20 seconds.</p>' +
      joinAsHTML() +
      '<button type="button" class="inv-tour" data-act="invitee-tour">' +
        '<span class="inv-play" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span>' +
        '<span class="inv-tour-txt"><b>New to OurStop?</b><span>Watch the 30-second tour</span></span></button>' +
      '<p class="inv-foot">Only this room can see your starting point. Nothing is sold.</p>' +
      '</section>';
  }
  // Once they have identified: "Meeting at <stop>" with a shortcut straight to swiping.
  function inviteeNextHTML() {
    var meet = S.data.room.meet, me = S.me;
    if (!meet || !me || S.route !== 'where' || hasVoted(me) || me === roomHostId(S.data.room)) return '';
    return '<section class="panel invitee-next"><p class="invitee-meet">' + icon('pin', 'sm') + 'Meeting at <b>' + esc(meet.name) + '</b></p>' +
      '<a class="btn btn-primary btn-block" href="#/r/' + esc(S.code) + '/food">Start swiping →</a></section>';
  }

  // One person in the "Who's coming" sheet: a compact row; tapping it opens search, Locate and remove.
  function personRowHTML(p, i, isOpen) {
    var mine = p.id === S.me, origin = p.origin && p.origin.label, pid = esc(p.id);
    var st = p.origin && p.origin.station && stationIdx[p.origin.station] !== undefined ? subway.stations[stationIdx[p.origin.station]] : null;
    return '<div class="wp-row' + (isOpen ? ' open' : '') + '" data-person="' + pid + '">' +
      '<button type="button" class="wp-head" data-act="toggle-person" data-id="' + pid + '" aria-expanded="' + isOpen + '" aria-controls="wp-body-' + i + '">' +
        avatar(p, i, 'wp-av') +
        '<span class="wp-txt"><span class="wp-name">' + esc(p.name) + (mine ? '<span class="tag-you">You</span>' : '') + '</span>' +
          (origin
            ? '<span class="wp-sub">' + esc(origin) + (st ? stationBullets(st) : '') + '</span>'
            : '<span class="wp-sub need">Add starting point</span>') +
        '</span>' +
        '<span class="wp-chev" aria-hidden="true">' + '<svg class="icon sm" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>' + '</span>' +
      '</button>' +
      '<div class="wp-body" id="wp-body-' + i + '"' + (isOpen ? '' : ' hidden') + '>' +
        '<div class="wp-search">' +
          '<form class="origin-box" data-origin-form="' + pid + '" role="search">' +
            '<label class="grow" style="display:block"><span class="sr">' + esc(p.name) + '\'s starting point</span>' +
            '<input class="input-inline" name="q" value="' + esc(origin || '') + '" autocomplete="off" enterkeyhint="search" ' +
            'placeholder="Address, cross streets or a subway stop"></label>' +
            '<button class="locate" type="button" data-act="locate" data-id="' + pid + '" aria-label="Use ' + (mine ? 'my' : esc(p.name) + '\'s') + ' location">' +
              icon('locate', 'sm') + 'Locate</button>' +
          '</form>' +
          (canRemove(p.id) ? '<button class="remove" type="button" data-act="remove-person" data-id="' + pid + '" aria-label="' + (mine ? 'Leave this meetup' : 'Remove ' + esc(p.name)) + '">×</button>' : '') +
        '</div>' +
        '<div class="results-box" data-origin-results="' + pid + '" hidden></div>' +
        (mine && origin && S.data.room.meet && !hasVoted(p.id)
          ? '<a class="btn btn-primary btn-block start-swiping" href="#/r/' + esc(S.code) + '/food">Start swiping →</a>' : '') +
      '</div>' +
      '</div>';
  }
  function hasVoted(pid) { return (S.data.votes || []).some(function (v) { return v.person_id === pid; }); }

  // Just picked "I'm Cai": take them to their card and ask where they're coming from.
  function afterClaim(p) {
    var first = (p.name || '').trim().split(' ')[0] || p.name;
    if (S.route !== 'where') { toast('Hi ' + first + '!'); return; }
    var card = $('[data-person="' + p.id + '"]'), input = originInput(p.id);
    if (card) card.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
    if (input && !p.origin) input.focus({ preventScroll: true });
    toast(p.origin ? 'Hi ' + first + '!' : 'Hi ' + first + ' — where are you coming from?');
  }

  // A friend opening the invite link may already be on the list (the host
  // added them), so they can claim that name instead of adding a duplicate.
  function joinAsHTML() {
    var people = peopleList();
    return '<form class="inv-join" id="joinAsForm">' +
      '<div class="input-row"><label class="grow" style="display:block"><span class="sr">Your name</span>' +
      '<input class="input" name="name" maxlength="40" placeholder="Your name" autocomplete="given-name" required value="' + (people.length ? '' : esc(savedName())) + '"></label>' +
      '<button class="btn btn-primary" type="submit">Join</button></div>' +
      (people.length
        ? '<div class="inv-claim"><div class="caption">Already in the list? Tap your name</div>' +
          '<div class="chip-row" role="group" aria-label="Pick your name">' + people.map(function (p) {
            return '<button type="button" class="chip" data-act="claim-me" data-id="' + esc(p.id) + '">I\'m ' + esc(p.name) + '</button>';
          }).join('') + '</div></div>'
        : '') +
      '</form>';
  }

  // Both are New York wall-clock {date, time}; compared as if UTC, so the zone cancels out.
  function wallMinutes(w) { return Date.parse(w.date + 'T' + w.time + ':00Z') / 60000; }
  function setWhen(value) {
    // A picked time more than 15 minutes ago means "now" (the routes and hours would be for the past).
    if (value && wallMinutes(nyNow()) - wallMinutes(value) > 15) { toast('That time has passed — using now'); value = null; }
    S.data.room.meet_time = value;  // optimistic
    render();
    storeFor(S.code).updateRoom(S.code, { meet_time: value }).catch(fail);
  }

  // Origin search. Stations are local, so they show as soon as two letters
  // are typed; addresses go to Nominatim once per pause in typing (and only
  // for 3+ characters) to stay within its usage policy. A reply that arrives
  // after the query changed is dropped.
  var ORIGIN_DEBOUNCE_MS = 300;
  var originSearch = {};   // pid -> { timer, seq }

  function originState(pid) { return originSearch[pid] || (originSearch[pid] = { timer: 0, seq: 0 }); }

  function originInput(pid) { return $('[data-origin-form="' + pid + '"] input[name="q"]'); }

  function hideOriginResults(pid) {
    var st = originState(pid);
    clearTimeout(st.timer); st.seq++;
    var b = $('[data-origin-results="' + pid + '"]');
    if (b) { b.hidden = true; b.innerHTML = ''; }
  }

  function stationHits(q) {
    return subway.searchStations(q, 4).map(function (s) {
      var st = subway.stations[s.station];
      var lines = s.routes.map(function (r) { return r.label; }).join(' ');
      return { label: s.name + (lines ? ' (' + lines + ')' : ''), name: s.name, lines: lines, borough: s.borough,
        stationIdx: s.station, station: st.id };
    });
  }

  // Nominatim often returns the same place twice (a building and its address
  // node, or two ways of one street); keep the first of each.
  function dedupeAddresses(list) {
    var seen = {};
    return list.filter(function (a) {
      var kl = 'l:' + a.label.toLowerCase().replace(/\s+/g, ' ').trim();
      var kp = 'p:' + a.lat.toFixed(4) + ',' + a.lon.toFixed(4);
      if (seen[kl] || seen[kp]) return false;
      seen[kl] = seen[kp] = 1;
      return true;
    });
  }

  function paintOriginResults(pid, stations, addresses, note) {
    var hits = stations.concat(addresses);
    S.originHits = S.originHits || {};
    S.originHits[pid] = hits;
    var b = $('[data-origin-results="' + pid + '"]');
    if (!b) return;
    b.hidden = false;
    var body = hits.map(function (r, i) {
      var inner, aria;
      if (r.station) {
        var hint = r.borough ? '<span class="small muted">' + esc(r.borough) + '</span>' : '';
        inner = '<span class="grow">' + esc(r.name) + '</span>' + stationBullets(subway.stations[r.stationIdx]) + hint;
        aria = r.name + ' station' + (r.lines ? ', ' + r.lines + ' trains' : '') + (r.borough ? ', ' + r.borough : '');
      } else {
        inner = '<span class="grow">' + esc(r.label) + '</span><span class="small muted">address</span>';
        aria = r.label + ', address';
      }
      return '<button type="button" data-act="pick-origin" data-pid="' + esc(pid) + '" data-i="' + i + '" aria-label="' + esc(aria) + '">' + inner + '</button>';
    }).join('');
    if (!hits.length) body = '<div class="none">' + esc(note || 'No matches. Try cross streets like "Bedford & N 7th".') + '</div>';
    else if (note) body += '<div class="none">' + esc(note) + '</div>';
    b.innerHTML = body;
  }

  // now: true for Enter (skip the debounce).
  function searchOriginInline(pid, q, now) {
    var st = originState(pid);
    clearTimeout(st.timer);
    var seq = ++st.seq;
    q = (q || '').trim();
    if (q.length < 2) { hideOriginResults(pid); return; }
    var stations = stationHits(q);
    if (q.length < 3) { paintOriginResults(pid, stations, [], stations.length ? '' : 'Keep typing…'); return; }
    paintOriginResults(pid, stations, [], 'Searching addresses…');
    st.timer = setTimeout(async function () {
      var addrs, note = '';
      try {
        addrs = dedupeAddresses((await Places.geocode(q)).map(function (a) {
          return { label: a.label, lat: +a.lat.toFixed(5), lon: +a.lon.toFixed(5) };
        }));
      } catch (err) {
        console.error(err);
        addrs = [];
        note = stations.length ? 'Address search is down — pick a station above, or try a subway station name.'
          : 'Address search is down — try a subway station name.';
      }
      var input = originInput(pid);
      if (seq !== st.seq || !input || input.value.trim() !== q) return;   // stale
      paintOriginResults(pid, stations, addrs, note);
    }, now ? 0 : ORIGIN_DEBOUNCE_MS);
  }

  $app.addEventListener('input', function (e) {
    var f = e.target.form;
    if (e.target.name !== 'q' || !f || !f.hasAttribute('data-origin-form')) return;
    searchOriginInline(f.getAttribute('data-origin-form'), e.target.value);
  });
  // Clicking a result keeps focus in the search box (Safari would otherwise
  // drop focus to the page, letting a pending redraw remove the results).
  $app.addEventListener('mousedown', function (e) {
    if (e.target.closest('.results-box button')) e.preventDefault();
  });
  $app.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var card = e.target.closest && e.target.closest('.wp-row');
    var box = card && card.querySelector('[data-origin-results]');
    if (!box || box.hidden) return;
    var pid = box.getAttribute('data-origin-results');
    var fromResults = box.contains(e.target);
    hideOriginResults(pid);
    if (fromResults) { var i = originInput(pid); if (i) i.focus(); }
    e.preventDefault();
  });

  async function saveOrigin(pid, origin) {
    var p = peopleList()[personIndex(pid)];
    if (!p) return;
    p.origin = origin;   // optimistic
    render();
    try { await storeFor(S.code).updatePerson(pid, { origin: origin }); } catch (err) { fail(err); refresh(); }
  }

  function locateFor(pid) {
    if (!navigator.geolocation) { toast('Location is not available here — search an address instead.'); return; }
    var btn = $('[data-act="locate"][data-id="' + pid + '"]');
    if (btn) btn.disabled = true;
    navigator.geolocation.getCurrentPosition(function (pos) {
      var lat = pos.coords.latitude, lon = pos.coords.longitude;
      var near = subway.nearbyStations(lat, lon)[0];
      saveOrigin(pid, { label: 'Near ' + subway.stations[near.station].name, lat: +lat.toFixed(5), lon: +lon.toFixed(5) });
    }, function () {
      if (btn) btn.disabled = false;
      toast('Couldn\'t get your location — search an address instead.');
    }, { enableHighAccuracy: false, timeout: 10000 });
  }

  // Map tiles: OpenStreetMap first (keyless; CARTO now wants an API key and OSM
  // blocks server-relayed tiles). Some networks can't reach OSM's tile servers,
  // so if tiles fail or nothing has loaded after a few seconds, switch to Esri's
  // light gray basemap with its label layer.
  function addBaseTiles(map) {
    var osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);
    var loaded = 0, errors = 0, switched = false, esriLoaded = 0, esriErrors = 0, noted = false;
    // Both tile sources down (or nothing at all after ~8 s): say so on the map
    // instead of leaving a blank grey box. The markers and the list still work.
    function mapNote() {
      var el = map.getContainer();
      if (noted || !el.isConnected || loaded || esriLoaded) return;
      noted = true;
      var note = document.createElement('div');
      note.className = 'map-note';
      note.setAttribute('role', 'status');
      note.textContent = 'Map couldn\'t load — the list below still works.';
      note.style.cssText = 'position:absolute;left:8px;right:8px;top:8px;z-index:1000;padding:8px 10px;' +
        'border-radius:10px;background:var(--card,#fff);color:var(--ink,#222);font-size:13px;' +
        'box-shadow:0 1px 4px rgba(0,0,0,.18);text-align:center;pointer-events:none';
      el.appendChild(note);
    }
    function useEsri() {
      if (switched || !map.getContainer().isConnected) return;  // already switched, or the map was closed
      switched = true;
      map.removeLayer(osm);
      var base = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_';
      var esri = L.tileLayer(base + 'Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16,
        attribution: '© <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, OSM' }).addTo(map);
      L.tileLayer(base + 'Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16 }).addTo(map);
      esri.on('tileload', function () { esriLoaded++; });
      esri.on('tileerror', function () { if (++esriErrors >= 2 && !esriLoaded) mapNote(); });
    }
    osm.on('tileload', function () { loaded++; });
    osm.on('tileerror', function () { if (++errors >= 2 && !loaded) useEsri(); });
    setTimeout(function () { if (!loaded) useEsri(); }, 4000);
    setTimeout(mapNote, 8000);
  }

  // ------------------------------------------------------------ 2 spots (ranked stops + map)
  function computeOptions() {
    var people = peopleList().filter(function (p) { return toSubwayOrigin(p.origin); });
    var period = currentPeriod();
    var key = JSON.stringify([period, people.map(function (p) { return [p.id, p.origin]; })]);
    if (key !== S.optionsKey) {
      S.optionsKey = key;
      S.optionsPeople = people;
      S.options = people.length >= 2 ? subway.fairMeet(people.map(function (p) { return toSubwayOrigin(p.origin); }), 3, period) : [];
    }
    return { people: S.optionsPeople, options: S.options };
  }

  // Times for a specific station (used when the chosen stop isn't in the top 3 anymore).
  function evaluateStation(people, idx) {
    var times = [], paths = [];
    people.forEach(function (p) {
      var r = subway.timesFrom(toSubwayOrigin(p.origin), currentPeriod());
      times.push(r.time[idx]); paths.push(r.path(idx));
    });
    return { station: idx, times: times, paths: paths, max: Math.max.apply(null, times),
      total: times.reduce(function (a, b) { return a + b; }, 0) };
  }

  // Everyone's trip to one stop: {ids, times, paths} for the people who have a
  // starting point (same order as peopleList). Used by the Spots page for the chosen
  // stop and by the plan card. Cached: routing every person is the costly part.
  var tripsCache = { key: '', val: null };
  function tripsTo(idx) {
    var people = peopleList().filter(function (p) { return toSubwayOrigin(p.origin); });
    var key = JSON.stringify([idx, currentPeriod(), people.map(function (p) { return [p.id, p.origin]; })]);
    if (tripsCache.key !== key) {
      var ev = people.length ? evaluateStation(people, idx) : { station: idx, times: [], paths: [], max: 0, total: 0 };
      ev.ids = people.map(function (p) { return p.id; });
      tripsCache = { key: key, val: ev };
    }
    return tripsCache.val;
  }

  // Spots v2. Cards sort by "Fairest" (subway.fairMeet order) or "Least total travel"
  // (sum of everyone's minutes, ties by the longest trip). The choice is a UI flag, not room state.
  function spotMinutes(o) { return o.times.map(mins); }
  function spotTotal(o) { return spotMinutes(o).reduce(function (a, b) { return a + b; }, 0); }

  // One fairness line: every person as an avatar dot at their minutes on a shared 0..scale track.
  function fairTrackHTML(people, o, scale) {
    var ms = spotMinutes(o), pct = function (m) { return Math.min(100, Math.max(0, 100 * m / scale)); };
    var lo = Math.min.apply(null, ms), hi = Math.max.apply(null, ms);
    var dots = people.map(function (p, i) {
      var pi = personIndex(p.id);
      return '<span class="fair-dot" style="left:' + pct(ms[i]) + '%;background:' + SLOT_HEX[pi % SLOT_HEX.length] + '" title="' +
        esc(p.name) + ': ' + ms[i] + ' min">' + initial(p.name) + '</span>';
    }).join('');
    return '<div class="fair" role="img" aria-label="Trip minutes on a 0 to ' + scale + ' minute scale, from ' + lo + ' to ' + hi + '">' +
      '<div class="fair-rail"><i class="fair-band" style="left:' + pct(lo) + '%;width:' + (pct(hi) - pct(lo)) + '%"></i>' + dots + '</div>' +
      '<div class="fair-scale" aria-hidden="true"><span>0</span><span>' + scale + ' min</span></div></div>';
  }

  // Compact per-person line: "You 25 · Maya 32 · Jun 20 · Leo 29 min".
  function fairListHTML(people, o) {
    var ms = spotMinutes(o);
    return '<p class="fair-list num">' + people.map(function (p, i) {
      return '<span class="trip-row"><span class="who" style="color:' + SLOT_INK[personIndex(p.id) % SLOT_INK.length] + '">' + esc(p.name) +
        '</span> <b>' + ms[i] + '</b></span>';
    }).join('<span class="sep" aria-hidden="true"> · </span>') + ' min</p>';
  }

  // Swipeable card row: dots follow the scroll; a chosen stop's card is brought into view.
  function wireSpotRow(openIdx, keepLeft) {
    var row = document.getElementById('spotRow'), dots = document.getElementById('spotDots');
    if (!row) return;
    var cards = row.querySelectorAll('.spot-card');
    function sync() {
      S.spotLeft = row.scrollLeft;
      if (!dots || cards.length < 2) return;
      var step = cards[1].offsetLeft - cards[0].offsetLeft;
      var i = Math.max(0, Math.min(cards.length - 1, Math.round(row.scrollLeft / step)));
      Array.prototype.forEach.call(dots.children, function (d, k) { d.classList.toggle('on', k === i); });
    }
    if (keepLeft != null) row.scrollLeft = keepLeft;
    else if (openIdx > 0 && cards[openIdx]) row.scrollLeft = cards[openIdx].offsetLeft;
    row.addEventListener('scroll', sync, { passive: true });
    sync();
  }

  function renderSpots() {
    var meet = S.data.room.meet, t = hangoutTime();
    var res = computeOptions(), people = res.people, options = res.options.slice();
    var chosenIdx = meet && stationIdx[meet.station] !== undefined ? stationIdx[meet.station] : -1;
    var head = topbar('Meetup spots', roomHeaderBack(''), roomHeaderRight());
    if (people.length < 2) {
      return show('<main class="screen">' + head + '<div class="content">' +
        '<div class="panel"><div class="empty">Add at least two starting points and OurStop will find the stop where nobody\'s trip is long.</div>' +
        '<a class="btn btn-outline btn-block" href="#/r/' + esc(S.code) + '">Add starting points</a></div>' +
        '</div></main>');
    }
    if (chosenIdx >= 0 && !options.some(function (o) { return o.station === chosenIdx; })) {
      options.unshift(tripsTo(chosenIdx));
    }
    var byTotal = S.spotSort === 'total';
    if (byTotal) {
      options.sort(function (a, b) {
        return spotTotal(a) - spotTotal(b) || mins(a.max) - mins(b.max);
      });
    }
    var fastest = Math.min.apply(null, options.map(function (o) { return mins(o.max); }));
    var longestMin = Math.max.apply(null, options.map(function (o) { return mins(o.max); }));
    var scale = Math.max(10, Math.ceil(longestMin / 10) * 10);   // shared fairness scale, minutes
    var rowKey = [byTotal, chosenIdx, options.map(function (o) { return o.station; }).join(',')].join('|');
    var keepLeft = S.spotRowKey === rowKey ? S.spotLeft : null;
    S.spotRowKey = rowKey;

    var html = '<main class="screen">' + head + '<div class="content spots-v2">' + planCardHTML() +
      '<div class="map-card"><div id="map" role="region" aria-label="Map of everyone\'s starting points and suggested stops"></div></div>' +
      '<div class="sort-chips" role="group" aria-label="Sort stops">' +
        '<button class="chip" type="button" data-act="spot-sort" data-sort="fair" aria-pressed="' + (!byTotal) + '">Fairest</button>' +
        '<button class="chip" type="button" data-act="spot-sort" data-sort="total" aria-pressed="' + byTotal + '">Least total travel</button>' +
      '</div>' +
      '<p class="leaving-line">Leaving <b>' + esc(whenLabel(t)) + '</b> · from MTA schedules</p>' +
      '<div class="spot-row" id="spotRow">';
    var openIdx = -1;
    options.forEach(function (o, k) {
      var st = subway.stations[o.station], chosen = o.station === chosenIdx;
      if (chosen) openIdx = k;
      var extra = mins(o.max) - fastest, ms = spotMinutes(o), total = spotTotal(o);
      var spread = Math.max.apply(null, ms) - Math.min.apply(null, ms);
      html += '<article class="option spot-card' + (chosen ? ' chosen' : '') + '">' +
        '<div class="spot-head"><div class="spot-title">' +
          '<p class="spot-kicker">#' + (k + 1) + ' ' + (byTotal ? 'Least total' : 'Fairest') + '</p>' +
          '<h2>' + esc(st.name) + '</h2>' + stationBullets(st) + '</div>' +
          '<div class="spot-max"><div class="big num">' + mins(o.max) + '<span> min</span></div><div class="cap">longest trip</div>' +
            (extra >= 2 ? '<div class="plus num">+' + extra + ' min</div>' : '') + '</div></div>' +
        fairTrackHTML(people, o, scale) +
        fairListHTML(people, o) +
        '<div class="spot-why"><p class="why-title">Why ' + esc(st.name) + '?</p>' +
          '<p>Nobody rides more than <b>' + mins(o.max) + ' min</b>, and everyone arrives within <b>' + spread +
          ' min</b> of each other. Total travel <b>' + total + ' min</b>.</p></div>' +
        placesHTML(st) +
        (chosen
          ? '<div class="option-next">' +
            '<p class="chosen-note">Everyone in the room now sees this stop.</p>' +
            '<a class="btn btn-primary btn-block btn-pick-full" href="#/r/' + esc(S.code) + '/food">Pick a place to eat →</a>' +
            '<div class="option-next-row">' +
              '<a class="btn btn-outline" data-act="match-split" href="' + ledgerHref() + '">Split the bill</a>' +
              '<button class="btn btn-outline" type="button" data-act="change-stop">Change stop</button>' +
            '</div></div>'
          : '<button class="btn btn-outline btn-block" type="button" data-act="meet" data-station="' + o.station + '">Meet here</button>') +
        '</article>';
    });
    html += '</div>' +
      '<div class="spot-dots" id="spotDots" aria-hidden="true">' + options.map(function (o, k) {
        return '<i' + (k === 0 ? ' class="on"' : '') + '></i>';
      }).join('') + '</div>' +
      '<p class="disclaimer">Estimated from MTA schedules for that time — check live service before you go.</p>' +
      footerHTML() + '</div></main>';
    show(html);
    drawMap(people, options, chosenIdx);
    wireSpotRow(openIdx, keepLeft);
  }

  function drawMap(people, options, chosenIdx) {
    var el = $('#map');
    if (!window.L || !el) return;
    var map = L.map(el, { zoomControl: false, attributionControl: true, scrollWheelZoom: false });
    addBaseTiles(map);
    L.control.zoom({ position: 'bottomright' }).addTo(map);
    // Fit only the origins and the candidate stops.
    var pts = [], origins = [];
    people.forEach(function (p) {
      var o = p.origin, lat = o.lat, lon = o.lon;
      if (o.station) { var st = subway.stations[stationIdx[o.station]]; lat = st.lat; lon = st.lon; }
      origins.push({ p: p, lat: lat, lon: lon });
      pts.push([lat, lon]);
    });
    options.forEach(function (o) { var st = subway.stations[o.station]; pts.push([st.lat, st.lon]); });
    map.fitBounds(pts, { padding: [36, 36], maxZoom: 13 });
    origins.forEach(function (q) {
      var pi = personIndex(q.p.id);
      L.marker([q.lat, q.lon], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13],
        html: '<div class="map-pin" style="background:' + SLOT_HEX[pi % SLOT_HEX.length] + '">' + initial(q.p.name) + '</div>' }), title: q.p.name }).addTo(map);
    });
    // Numbered stop pins: if one sits within 28px of an earlier pin on screen, nudge it right.
    var shown = [];
    options.forEach(function (o, k) {
      var st = subway.stations[o.station], pt = map.latLngToContainerPoint([st.lat, st.lon]);
      for (var n = 0; n < 3 && shown.some(function (q) { return q.distanceTo(pt) < 28; }); n++) pt = pt.add([30, 0]);
      shown.push(pt);
      L.marker(map.containerPointToLatLng(pt), { zIndexOffset: 1000, icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15],
        html: '<div class="map-pin map-opt' + (o.station === chosenIdx ? ' chosen' : '') + '">' + (k + 1) + '</div>' }), title: st.name }).addTo(map);
    });
    S.map = map;
  }

  // ------------------------------------------------------------ 3 food (pick a spot)
  var RESERVABLE = { restaurant: true, bar: true, pub: true, cafe: true };
  var SWIPE_PX = 100, FLICK_PX_PER_MS = 0.5, THROW_MS = 200, SPRING_MS = 260;

  var drag = null;          // the card under the pointer: {card, id, x0, lastX, lastT, dx, vel, moved}
  var throwing = false;     // a card is flying off; don't re-render under it

  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  // Tiny vibration cues: a light tick for a vote, a short pattern for a match or a locked plan.
  // No-op without the Vibration API, and when the person asked for less motion.
  var HAPTIC = { light: 10, success: [15, 40, 25] };
  function haptic(kind) {
    if (!HAPTIC[kind] || reducedMotion() || typeof navigator.vibrate !== 'function') return;
    try { navigator.vibrate(HAPTIC[kind]); } catch (e) { /* blocked by the browser */ }
  }
  function spotKey() { var meet = S.data.room.meet; return meet.station + ':' + S.venueKind + ':' + S.venueRadius; }
  function voteTally() {
    var tally = {};
    (S.data.votes || []).forEach(function (v) {
      if (personIndex(v.person_id) < 0) return;
      var t = tally[v.venue_id] || (tally[v.venue_id] = { id: v.venue_id, venue: v.venue, yes: [], no: [] });
      (v.vote > 0 ? t.yes : t.no).push(v.person_id);
    });
    return tally;
  }
  // People in the room who have voted at least once (in people order).
  function roomVoters() {
    return Plan.voters(S.data.votes, peopleList().map(function (p) { return p.id; }));
  }
  // A match: a place every person who has voted said yes to, once two or more have voted.
  function roomMatches(tally) {
    return Plan.matches(tally || voteTally(), roomVoters());
  }
  // "Dee hasn't swiped yet" / "Dee and Eve haven't swiped yet" / ''.
  function notSwipedLine() {
    var v = roomVoters();
    return Plan.notSwipedText(peopleList().filter(function (p) { return v.indexOf(p.id) < 0; })
      .map(function (p) { return { name: p.name, you: p.id === S.me }; }));
  }
  // "2 of 4 have swiped" next to the match text, so a match from two votes is visibly early.
  function swipedCountLine() {
    return Plan.swipedCountText(roomVoters().length, peopleList().length);
  }
  function matchProgressLine() {
    var a = swipedCountLine(), b = notSwipedLine();
    return a && b ? a + ' · ' + b : a || b;
  }
  function votersLiked(m) {
    var n = roomVoters().length;
    return m.yes.length + ' of ' + n + ' voters liked';
  }
  function ledgerHref() { return '#/r/' + esc(S.code) + '/ledger'; }
  // Matches this device has already celebrated, per room.
  function seenMatchKey() { return 'pintu_matches_seen_' + S.code; }
  function seenMatches() {
    try { var a = JSON.parse(lsGet(seenMatchKey()) || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
  }
  function markMatchSeen(id) {
    var a = seenMatches();
    if (a.indexOf(id) < 0) { a.push(id); lsSet(seenMatchKey(), JSON.stringify(a.slice(-50))); }
  }
  // Rooms from before the seen-list existed have no key on this device: count
  // what is already a match (and the locked plan) as seen, silently, so opening
  // an old room never pops "It's a match" for last week's pick.
  function seedSeenMatches() {
    var p = currentPlan();
    var seed = Plan.seedSeen(lsGet(seenMatchKey()), roomMatches().map(function (m) { return m.id; }), p && p.venueId);
    if (seed) lsSet(seenMatchKey(), JSON.stringify(seed));
  }
  // Which match (if any) the food page celebrates. Picked during render, so a
  // match that arrives with someone else's vote (refresh) shows up too. It is
  // marked seen as soon as it shows, and stays up until dismissed.
  function celebrationFor(matches) {
    // Only celebrate on this device once I've liked the place myself: before that,
    // "everyone else liked it" is a nudge (the card is already first in the deck),
    // not a match I was part of.
    var me = meFor(S.code);
    matches = (matches || []).filter(function (m) { return me && m.yes && m.yes.indexOf(me) >= 0; });
    var c = S.celebrate;
    if (c && c.code === S.code && matches.some(function (m) { return m.id === c.id; })) {
      return matches.filter(function (m) { return m.id === c.id; })[0];
    }
    S.celebrate = null;
    var seen = seenMatches();
    var fresh = matches.filter(function (m) { return seen.indexOf(m.id) < 0; })[0];
    if (!fresh) return null;
    S.celebrate = { code: S.code, id: fresh.id };
    markMatchSeen(fresh.id);
    return fresh;
  }
  // A safe link to book (or at least see) the place: its own booking page, else its website.
  function reserveLink(v) {
    var book = safeUrl(v.book), site = safeUrl(v.website);
    // "Reserve" only for a real booking provider; anything else is just the website.
    if (book && Places.isBookingUrl(book)) return { href: book, label: 'Reserve' };
    if (site && Places.isBookingUrl(site)) return { href: site, label: 'Reserve' };
    var any = site || book;
    return any ? { href: any, label: 'Website' } : null;
  }
  function matchCelebrationHTML(m) {
    var list = S.venues[spotKey()] || [];
    var v = list.filter(function (x) { return x.id === m.id; })[0] || m.venue || {};
    var res = reserveLink(v);
    return '<div class="match-overlay" data-act="match-dismiss-bg">' +
      '<section class="match-card" role="dialog" aria-modal="true" aria-labelledby="matchTitle" tabindex="-1">' +
        venueArtOpen(v).replace(' data-gphoto="' + esc(v.id) + '"', '') + '</div>' +
        '<div class="match-body">' +
          '<div class="match-eyebrow"><svg class="icon sm" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>It\'s a match</div>' +
          '<h2 id="matchTitle">' + esc(v.name || 'This place') + '</h2>' +
          '<p class="match-sub">' + esc(votersLiked(m)) + ' it' + (v.cuisine ? ' · ' + esc(Places.cuisineLabel(v.cuisine)) : '') + '</p>' +
          (matchProgressLine() ? '<p class="match-wait">' + esc(matchProgressLine()) + '</p>' : '') +
          '<div class="match-actions">' +
            (res ? '<a class="btn btn-outline-quiet" href="' + esc(res.href) + '" target="_blank" rel="noopener">' + esc(res.label) + '</a>' : '') +
            '<a class="btn btn-outline-quiet" href="' + esc(Places.googleMapsLink(v)) + '" target="_blank" rel="noopener">Map</a>' +
            '<button class="btn btn-primary" type="button" data-act="lock-plan" data-v="' + esc(m.id) + '">Go here</button>' +
          '</div>' +
          '<button class="btn btn-ghost btn-block" type="button" data-act="match-dismiss">Keep swiping</button>' +
        '</div></section></div>';
  }
  function dismissMatch() {
    S.celebrate = null;
    var o = $app.querySelector('.match-overlay');
    if (o) o.remove();
    var c = $app.querySelector('.venue-card');
    if (c) c.focus({ preventScroll: true });
  }
  function matchBannerHTML(m, seeHref) {
    var wait = matchProgressLine();
    return '<section class="match-banner" role="status"><svg class="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>' +
      '<span class="mb-txt"><b>It\'s a match:</b> ' + esc(votersLiked(m)) + ' ' + esc(m.venue.name) +
        (wait ? '<span class="mb-wait">' + esc(wait) + '</span>' : '') + '</span>' +
      '<span class="mb-acts">' + (seeHref ? '<a href="' + seeHref + '">See</a>' : '') +
        '<button class="btn btn-sm btn-primary" type="button" data-act="lock-plan" data-v="' + esc(m.id) + '" aria-label="Go here: lock in ' + esc(m.venue.name) + '">Go here</button></span>' +
      '</section>';
  }

  // ------------------------------------------------------------ tonight's plan (room.meet.plan)
  function currentPlan() { return planOf(S.data && S.data.room.meet); }
  function planOf(meet) { return meet && meet.plan && meet.plan.name ? meet.plan : null; }
  // Identifies one lock: the same place locked again later is a new lock.
  function planStamp(p) { return p ? (p.lockedAt || p.at || '') + '|' + p.venueId : ''; }
  function nameOf(pid) {
    if (pid && pid === S.me) return 'You';
    var p = peopleList()[personIndex(pid)];
    return p ? p.name : 'Someone';
  }
  // After a reload: someone else locked (or re-locked) a plan. Toast it once.
  function noticePlan() {
    var code = S.code, p = currentPlan(), stamp = planStamp(p), prev = S.planSeen[code];
    S.planSeen[code] = stamp;
    if (!p || prev === undefined || stamp === prev || (S.me && p.lockedBy === S.me)) return;
    toast(nameOf(p.lockedBy) + ' locked in ' + p.name);
  }
  // The place behind a venue id: the loaded deck, else the snapshot saved with the votes.
  function findVenue(id) {
    var list = S.data.room.meet ? (S.venues[spotKey()] || []) : [];
    var v = list.filter(function (x) { return x.id === id; })[0];
    if (v) return v;
    var row = (S.data.votes || []).filter(function (x) { return x.venue_id === id && x.venue; })[0];
    return row ? row.venue : null;
  }
  // {head: 'Fri 8:00 PM' | 'Leaving now', lead: 'Tonight', time: '8 PM', eyebrow: "Tonight's plan"}
  function planWhen() {
    // A plan with a chosen day and time says so: "Tonight · 7:30 PM", "Sat, Dec 13 · 7:00 PM".
    var mw = Plan.meetWhen(currentPlan());
    if (mw) return { head: mw.head, lead: mw.lead, time: mw.time, eyebrow: mw.eyebrow, timed: true };
    var t = hangoutTime(), today = nyNow().date === t.date, evening = t.min >= 17 * 60;
    var eyebrow = today ? (evening ? 'Tonight\'s plan' : 'Today\'s plan') : 'Plan for ' + DAY_NAMES[t.dow];
    if (t.isNow) return { head: 'Leaving now', lead: 'Heading out now', time: '', eyebrow: eyebrow };
    return { head: DAY_NAMES[t.dow] + ' ' + clock(t.time), lead: today ? (evening ? 'Tonight' : 'Today') : DAY_NAMES[t.dow],
      time: clock(t.time).replace(':00 ', ' '), eyebrow: eyebrow };
  }
  function directionsLink(p) {
    var dest = p.address ? p.name + ', ' + p.address + ', New York' : p.lat + ',' + p.lon;
    return 'https://www.google.com/maps/dir/?api=1&travelmode=transit&destination=' + encodeURIComponent(dest);
  }
  // Everyone's trip to the stop: one row per person, with line bullets and minutes.
  function planTripsFor(meet) {
    var idx = stationIdx[meet.station];
    return idx !== undefined && subway ? tripsTo(idx) : null;
  }
  // "Are you in?" (people[].rsvp). Only the three answers count; anything else reads as no answer.
  function rsvpOf(p) { return p && (p.rsvp === 'in' || p.rsvp === 'maybe' || p.rsvp === 'out') ? p.rsvp : null; }
  function rsvpTagHTML(rs) {
    var label = rs === 'out' ? 'can\'t' : rs;
    return '<span class="rsvp-tag ' + rs + '">' + (rs === 'out' ? '' : '<i aria-hidden="true"></i>') + label + '</span>';
  }
  function rsvpRowHTML(me) {
    var cur = rsvpOf(peopleList()[personIndex(me)]);
    var opts = [['in', 'I\'m in'], ['maybe', 'Maybe'], ['out', 'Can\'t']];
    return '<div class="rsvp" role="group" aria-label="Are you in?"><span class="rsvp-q">Are you in?</span><div class="rsvp-seg">' +
      opts.map(function (o) {
        return '<button class="rsvp-btn ' + o[0] + '" type="button" data-act="rsvp" data-rsvp="' + o[0] + '" aria-pressed="' + (cur === o[0]) + '">' + o[1] + '</button>';
      }).join('') + '</div></div>';
  }
  // Saves the answer at once (the same tap again clears it). The room's change signal then re-renders everyone.
  async function setRsvp(value) {
    var pid = S.me, p = pid && peopleList()[personIndex(pid)];
    if (!p) return;
    var next = Plan.rsvpToggle(rsvpOf(p), value), code = S.code;
    p.rsvp = next;   // optimistic
    S.lockFocus = '.rsvp [data-act="rsvp"][data-rsvp="' + (next || value) + '"]';
    render();
    try { await storeFor(code).updatePerson(pid, { rsvp: next }); }
    catch (err) { fail(err); refresh(); }
  }
  function routeRowsHTML(meet, trips) {
    var rows = peopleList().map(function (p, i) {
      var k = trips ? trips.ids.indexOf(p.id) : -1;
      var rs = rsvpOf(p);
      // Your own row shows your name once, with the "You" tag. With no name set the person is
      // called "You" already, so the tag alone stands in for it.
      var mine = p.id === S.me, named = !mine || (p.name || '').trim() !== 'You';
      var nm = (named ? esc(p.name) : '') + (mine ? '<span class="tag-you">You</span>' : '');
      return '<li class="plan-row' + (rs === 'out' ? ' is-out' : '') + '">' + avatar(p, i, 'xs') + '<span class="nm">' + nm + '</span>' +
        (rs ? rsvpTagHTML(rs) : '') +
        (k >= 0
          ? '<span class="via">' + legsHTML(trips.paths[k]) + '</span><span class="mins num">' + mins(trips.times[k]) + ' min</span>'
          : p.id === S.me
            ? '<a class="nostart-add" href="#/r/' + esc(S.code) + '" data-act="add-origin">Add where you\'re coming from</a>'
            : '<span class="caption nostart">— no starting point</span>') + '</li>';
    }).join('');
    return '<ul class="plan-rows" aria-label="Everyone\'s trip to ' + esc(meet.name) + '">' + rows + '</ul>';
  }
  function planCardHTML() {
    var plan = currentPlan();
    if (!plan) return '';
    var meet = S.data.room.meet, w = planWhen(), res = reserveLink(plan);
    var rowsHTML = routeRowsHTML(meet, planTripsFor(meet));
    return '<section class="plan-card" aria-labelledby="planTitle">' +
      '<div class="plan-eyebrow">' + icon('check', 'sm') + esc(w.eyebrow) + '</div>' +
      '<h2 class="plan-title" id="planTitle" tabindex="-1"><span class="num">' + esc(w.head) + '</span> · ' + esc(plan.name) + ' · ' + esc(meet.name) + '</h2>' +
      (plan.address ? '<div class="plan-addr">' + icon('pin', 'sm') + esc(plan.address) + '</div>' : '') +
      rowsHTML +
      '<div class="plan-actions">' +
        '<button class="btn btn-primary btn-block" type="button" data-act="share-plan">' + icon('share', 'sm') + 'Share plan</button>' +
        '<div class="plan-links">' +
          (res ? '<a class="btn btn-sm btn-outline-quiet" href="' + esc(res.href) + '" target="_blank" rel="noopener">' + esc(res.label) + '</a>' : '') +
          '<a class="btn btn-sm btn-outline-quiet" href="' + esc(directionsLink(plan)) + '" target="_blank" rel="noopener">Directions</a>' +
          '<a class="btn btn-sm btn-outline-quiet" data-act="match-split" href="' + ledgerHref() + '">Split the bill</a>' +
          (Plan.meetingAt(plan) ? '<button class="btn btn-sm btn-outline-quiet" type="button" data-act="add-calendar">Add to calendar</button>' : '') +
        '</div>' +
        '<button class="plan-change" type="button" data-act="unlock-plan">Change plan</button>' +
      '</div></section>';
  }
  // The locked plan as a ticket (food screen, once a plan exists): photo hero, time, everyone's
  // route, quick actions, and a sticky footer. "See other places" (S.planPeek) shows the deck instead.
  function renderTicket(meet) {
    var plan = currentPlan(), w = planWhen();
    var head = topbar('Your plan', roomHeaderBack('/spots'), '<span class="slot"></span>');
    var v = findVenue(plan.venueId) || { id: plan.venueId, name: plan.name, cuisine: plan.cuisine, address: plan.address, lat: plan.lat, lon: plan.lon };
    var tally = voteTally(), voters = roomVoters().length, liked = tally[plan.venueId];
    var pill = liked && liked.yes.length && voters ? 'It\'s a match · ' + liked.yes.length + ' of ' + voters : 'Locked in';
    var trips = planTripsFor(meet), people = peopleList();
    // How far apart people are: the longest trip minus the shortest, once two or more have times.
    var ms = [];
    if (trips) people.forEach(function (p) { var k = trips.ids.indexOf(p.id); if (k >= 0) ms.push(mins(trips.times[k])); });
    var spread = ms.length >= 2 ? Math.max.apply(null, ms) - Math.min.apply(null, ms) : null;
    var res = reserveLink(plan), meetingAt = Plan.meetingAt(plan);
    var addr = (plan.address ? esc(plan.address) + ' · ' : '') + 'near ' + esc(meet.name);
    var tiles = '<a class="ticket-tile" href="' + esc(directionsLink(plan)) + '" target="_blank" rel="noopener">' + icon('route') + '<span>Directions</span></a>' +
      '<a class="ticket-tile" data-act="match-split" href="' + ledgerHref() + '">' + icon('dollar') + '<span>Split bill</span></a>' +
      (meetingAt ? '<button class="ticket-tile" type="button" data-act="add-calendar">' + icon('cal') + '<span>Calendar</span></button>' : '');
    var n = people.length, rsvp = Plan.rsvpSummary(people);
    show('<main class="screen plan-screen">' + head +
      '<div class="content plan-ticket">' +
        '<div class="plan-hero">' + venueArtOpen(v) + '</div><span class="plan-pill">' + esc(pill) + '</span></div>' +
        '<section class="ticket" aria-label="Plan ticket">' +
          '<div class="ticket-top"><span class="ticket-when">' + esc(w.timed ? w.head : 'Leaving now') + '</span>' +
            '<span class="ticket-ppl num">' + (rsvp.answered ? rsvp.text : n + (n === 1 ? ' person' : ' people')) + '</span></div>' +
          '<h2 class="ticket-name" id="planTitle" tabindex="-1">' + esc(plan.name) + '</h2>' +
          '<div class="ticket-addr">' + addr + '</div>' +
          (res ? '<a class="ticket-web" href="' + esc(res.href) + '" target="_blank" rel="noopener">' + esc(res.label) + '</a>' : '') +
          (spread !== null ? '<div class="ticket-spread">' + icon('clock', 'sm') + 'Everyone arrives within ' + spread + (spread === 1 ? ' minute' : ' minutes') + '</div>' : '') +
          routeRowsHTML(meet, trips) +
        '</section>' +
        (S.me ? rsvpRowHTML(S.me) : '') +
        '<div class="ticket-tiles" style="grid-template-columns:repeat(' + (meetingAt ? 3 : 2) + ',1fr)">' + tiles + '</div>' +
      '</div>' +
      '<div class="plan-foot"><div class="plan-foot-in">' +
        '<button class="btn btn-primary btn-block plan-share" type="button" data-act="share-plan">' + icon('share', 'sm') + 'Share the plan</button>' +
        '<div class="plan-foot-links">' +
          '<button class="plan-change" type="button" data-act="unlock-plan">Change plan</button>' +
          '<button class="plan-change" type="button" data-act="plan-peek">See other places</button>' +
        '</div>' +
      '</div></div>' +
    '</main>');
    fillGooglePhotos();
  }
  // ------------------------------------------------------------ lock sheet ("Go here" asks when)
  // S.lock = {code, id, day: 0 Tonight | 1 Tomorrow | 2-4 next weekdays | 'date', date, time: 'HH:MM',
  // timeMode: 'chip' | 'other'}. Days and times are New York wall-clock (see plan.js).
  function lockToday() { return Plan.nyParts(Date.now()); }
  function lockDate(L, now) { return L.day === 'date' ? L.date : Plan.addDays(now.date, L.day); }
  function lockChips(L, now) { var d = lockDate(L, now); return Plan.timeChips(d === now.date, now.min); }
  // Moving to another day keeps the chosen time when that day offers it, else the first chip.
  function setLockDay(L, day) {
    L.day = day;
    var now = lockToday(), chips = lockChips(L, now);
    if (L.timeMode === 'chip' && chips.indexOf(L.time) < 0) {
      if (chips.length) L.time = chips[0]; else L.timeMode = 'other';
    }
  }
  function openLock(id) {
    var v = findVenue(id);
    if (!v) return toast('That place isn\'t loaded yet — try again.');
    var cur = currentPlan();
    if (cur && cur.venueId === String(v.id)) return toast(v.name + ' is already the plan');
    var now = lockToday(), mt = S.data.room.meet_time;
    var L = { code: S.code, id: String(v.id), day: 0, date: now.date, time: '', timeMode: 'chip' };
    if (mt && mt.date && mt.time) {
      // The room already chose a leaving time: preselect it.
      var off = Plan.dayDiff(now.date, mt.date);
      L.date = mt.date;
      L.day = off >= 0 && off <= 4 ? off : 'date';
      L.time = mt.time;
      if (lockChips(L, now).indexOf(mt.time) < 0) L.timeMode = 'other';
    } else {
      L.day = lockChips(L, now).length ? 0 : 1;
      L.time = lockChips(L, now)[0] || '19:00';
    }
    S.lock = L;
    S.celebrate = null;   // the match overlay gives way to the sheet
    S.lockFocus = '.lock-sheet .sheet-x';
    render();
  }
  // Closes the sheet without locking ("Keep swiping", ×, backdrop, Escape).
  function closeLock() {
    var L = S.lock;
    S.lock = null;
    S.lockFocus = L ? '[data-act="lock-plan"][data-v="' + L.id + '"]' : null;
    render();
  }
  function lockSheetHTML() {
    var L = S.lock, now = lockToday(), v = findVenue(L.id) || {}, cur = currentPlan();
    var date = lockDate(L, now), chips = lockChips(L, now);
    var dayChip = function (k, label) {
      return '<button class="chip" type="button" data-act="lock-day" data-day="' + k + '" aria-pressed="' + (L.day === k) + '">' + esc(label) + '</button>';
    };
    var days = [dayChip(0, 'Tonight'), dayChip(1, 'Tomorrow')];
    for (var k = 2; k <= 4; k++) days.push(dayChip(k, Plan.weekday(Plan.addDays(now.date, k))));
    days.push('<button class="chip" type="button" data-act="lock-pick-date" aria-pressed="' + (L.day === 'date') + '">Pick a date</button>');
    var times = chips.map(function (t) {
      return '<button class="chip" type="button" data-act="lock-time" data-time="' + t + '" aria-pressed="' +
        (L.timeMode === 'chip' && L.time === t) + '">' + esc(Plan.clockText(t)) + '</button>';
    });
    times.push('<button class="chip" type="button" data-act="lock-time-other" aria-pressed="' + (L.timeMode === 'other') + '">Other</button>');
    var label = 'Lock in' + (L.time ? ' · ' + Plan.dayLabel(date, now.date) + ' ' + Plan.clockText(L.time) : '');
    return '<div class="sheet-backdrop" data-act="lock-close" aria-hidden="true"></div>' +
      '<div class="lock-sheet" role="dialog" aria-modal="true" aria-labelledby="lockTitle">' +
        '<div class="sheet-grab" aria-hidden="true"></div>' +
        '<div class="sheet-head"><div class="lock-head">' +
          '<p class="lock-kicker">Lock it in</p>' +
          '<h2 id="lockTitle">When are you meeting at ' + esc(v.name || 'this place') + '?</h2></div>' +
          '<button class="sheet-x" type="button" data-act="lock-close" aria-label="Close without locking">' + icon('x') + '</button></div>' +
        '<div class="sheet-body">' +
          '<div class="lock-group"><div class="lock-label" id="lockDayLabel">Day</div>' +
            '<div class="chip-row" role="group" aria-labelledby="lockDayLabel">' + days.join('') + '</div>' +
            (L.day === 'date' ? '<input type="date" class="input when-input num" data-lock-date value="' + esc(L.date) +
              '" min="' + esc(now.date) + '" aria-label="Meeting date">' : '') +
          '</div>' +
          '<div class="lock-group"><div class="lock-label" id="lockTimeLabel">Start time</div>' +
            '<div class="chip-row" role="group" aria-labelledby="lockTimeLabel">' + times.join('') + '</div>' +
            (L.timeMode === 'other' ? '<input type="time" class="input when-input num" data-lock-time value="' + esc(L.time) +
              '" step="1800" aria-label="Meeting time">' : '') +
          '</div>' +
          (cur && cur.venueId !== L.id ? '<p class="lock-note">Locking this replaces ' + esc(cur.name) + '.</p>' : '') +
          '<p class="lock-note">Everyone in the room sees the plan and their own route.</p>' +
          '<button class="btn btn-primary btn-lg btn-block" type="button" data-act="lock-confirm">' + esc(label) + '</button>' +
          '<button class="btn btn-ghost btn-block" type="button" data-act="lock-close">Keep swiping</button>' +
        '</div>' +
      '</div>';
  }
  function lockConfirm() {
    var L = S.lock;
    if (!L) return;
    var now = lockToday();
    if (!L.time) return toast('Pick a time first.');
    if (L.day === 'date' && !L.date) return toast('Pick a date first.');
    var at = Plan.meetingIso(lockDate(L, now), L.time);
    if (!at || Date.parse(at) < Date.now() - 15 * 60000) return toast('That time has passed — pick a later time.');
    S.lock = null;
    lockPlan(L.id, at);
  }
  // "Add to calendar": a .ics file made in the browser; the phone's calendar opens it.
  function downloadIcs() {
    var plan = currentPlan(), meet = S.data && S.data.room.meet;
    var ics = Plan.icsFor(plan, { code: S.code, stop: meet && meet.name, link: cloudLink(S.code), now: Date.now() });
    if (!ics) return toast('Pick a day and time for the plan first.');
    var blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob), a = document.createElement('a');
    var slug = plan.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'plan';
    a.href = url;
    a.download = 'ourstop-' + slug + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    toast('Calendar file ready — open it to add the plan.');
  }
  async function lockPlan(id, at) {
    var meet = S.data && S.data.room.meet;
    if (!meet) return;
    var v = findVenue(id);
    if (!v) return toast('That place isn\'t loaded yet — try again.');
    var cur = currentPlan();
    if (cur && cur.venueId === String(v.id)) return toast(v.name + ' is already the plan');
    // Two people can tap "Go here" at the same moment. Re-read the room first:
    // if someone else locked a plan since we loaded it, keep theirs (no silent
    // last-writer-wins) and show it. Still read-then-write, so a lock landing in
    // the gap between this read and the write can be lost; this closes the
    // common case where the other lock simply hasn't reached this phone yet.
    var code = S.code, fresh;
    try { fresh = await storeFor(code).load(code); } catch (err) { return fail(err); }
    if (S.code !== code || !S.data) return;
    var fm = fresh && fresh.room.meet, fp = planOf(fm);
    if (fp && planStamp(fp) !== planStamp(cur)) {
      S.data = fresh; S.me = meFor(code) || S.me; S.planSeen[code] = planStamp(fp); S.celebrate = null;
      render();
      return toast(fp.venueId === String(v.id) ? fp.name + ' is already the plan' : nameOf(fp.lockedBy) + ' already locked in ' + fp.name);
    }
    var base = fm && fm.station === meet.station ? fm : meet;
    var next = Object.assign({}, base, { plan: Plan.planFrom(v, S.me, at) });
    S.planSeen[code] = planStamp(next.plan);
    S.data.room.meet = next;   // optimistic
    S.celebrate = null; S.planPeek = false;
    haptic('success');
    render();
    var h = $('#planTitle');
    if (h) h.focus();
    announce('Plan locked: ' + v.name);
    try { await storeFor(code).updateRoom(code, { meet: next }); }
    catch (err) { fail(err); refresh(); }
  }
  async function unlockPlan() {
    var meet = S.data && S.data.room.meet, cur = currentPlan();
    if (!cur) return;
    if (!confirm('Change the plan? ' + cur.name + ' will be unlocked for everyone.')) return;
    var next = Object.assign({}, meet);
    delete next.plan;
    S.data.room.meet = next; S.planPeek = false;
    render();
    var h = $app.querySelector('main h1');
    if (h) { h.tabIndex = -1; h.focus(); }
    try { await storeFor(S.code).updateRoom(S.code, { meet: next }); toast('Plan unlocked — pick another place'); }
    catch (err) { fail(err); refresh(); }
  }
  async function sharePlan() {
    var plan = currentPlan();
    if (!plan) return;
    var w = planWhen();
    var demo = isDemo(S.code);
    var rs = Plan.rsvpSummary(peopleList());
    var text = Plan.shareText(plan, { lead: w.lead, time: w.time, timed: w.timed }, S.data.room.meet.name, cloudLink(S.code),
      rs.k > 0 ? rs.text : null);
    if (demo) text += ' (demo room — start a real meetup to share a link)';
    text += '\n' + ATTRIBUTION;
    if (navigator.share) {
      try { await navigator.share({ title: plan.name + ' · OurStop', text: text }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast('Plan copied — paste it in the group chat.'); }
    catch (e) { prompt('Copy the plan:', text); }
  }

  // Overlapping avatars for who is swiping, with one short line ("3 of 4 swiping").
  // The per-person counts go in the title and on each avatar's label. Tapping someone
  // who hasn't voted shares a nudge with the invite link.
  function voteProgressHTML(list) {
    var people = peopleList();
    if (people.length < 2) return '';
    // The deck is the "All" filter (meals; cafés and dessert are opt-in), same as the n / N counter.
    var deck = list ? list.filter(function (v) { return !Places.NOT_MEALS[Places.topGroup(v.group || Places.groupOf(v.cuisine, v.kind))]; }) : null;
    var prog = Plan.progress(people.map(function (p) { return p.id; }), S.data.votes, deck ? deck.map(function (v) { return v.id; }) : null);
    var started = 0, done = 0, detail = [];
    var faces = people.map(function (p, i) {
      var g = prog[p.id], sr, av = avatar(p, i, 'vp-av');
      if (g.state !== 'none') started++;
      if (g.state === 'done') done++;
      if (g.state === 'done') sr = 'finished';
      else if (g.state === 'progress') sr = g.n + (g.N ? ' of ' + g.N : '') + ' places';
      else sr = 'no votes yet';
      detail.push(p.name + ': ' + sr);
      if (g.state === 'none' && p.id !== S.me) {
        return '<button type="button" class="vp-face nudge" data-act="nudge" data-id="' + esc(p.id) + '" aria-label="' + esc(p.name) + ': ' + sr + '. Nudge ' + esc(p.name) + '">' + av + '</button>';
      }
      return '<span class="vp-face' + (g.state === 'done' ? ' done' : '') + '" role="img" aria-label="' + esc(p.name) + ': ' + sr + '">' + av + '</span>';
    }).join('');
    var line = done === people.length ? 'Everyone has finished' : started === 0 ? 'Nobody has swiped yet' : started + ' of ' + people.length + ' swiping';
    return '<div class="vote-progress" role="group" aria-label="Who has swiped" title="' + esc(detail.join(' · ')) + '">' +
      '<div class="vp-faces">' + faces + '</div><span class="vp-text">' + line + '</span></div>';
  }

  // ------------------------------------------------------------ undo (this device's votes)
  var undoStack = [];   // [{code, me, venueId, vote, name}], newest last
  function lastUndo() {
    while (undoStack.length) {
      var e = undoStack[undoStack.length - 1];
      if (e.code !== S.code || e.me !== S.me) return null;
      var still = (S.data.votes || []).some(function (v) { return v.person_id === e.me && v.venue_id === e.venueId && v.vote === e.vote; });
      if (still) return e;
      undoStack.pop();   // changed elsewhere (another tab, person removed): nothing to take back
    }
    return null;
  }
  function unmarkMatchSeen(id) {
    lsSet(seenMatchKey(), JSON.stringify(seenMatches().filter(function (x) { return x !== id; })));
  }
  async function undoVote() {
    if (!S.data || !S.me || throwing || drag) return;
    var e = lastUndo();
    if (!e) return toast('Nothing to undo');
    undoStack.pop();
    S.data.votes = S.data.votes.filter(function (v) { return !(v.person_id === e.me && v.venue_id === e.venueId); });
    if (S.celebrate && S.celebrate.id === e.venueId) S.celebrate = null;
    // Let a match that this undo breaks celebrate again if it comes back.
    if (!roomMatches().some(function (m) { return m.id === e.venueId; })) unmarkMatchSeen(e.venueId);
    S.pickId = e.venueId;   // the card comes back on top
    render();
    toast('Undid ' + (e.vote > 0 ? 'Like' : 'Pass') + ' on ' + e.name);
    try { await storeFor(e.code).unvote(e.code, e.me, e.venueId); } catch (err) { fail(err); refresh(); }
  }
  function isClosedAt(v, t) { return window.PintuHours.isOpenAt(v.hours, t.dow, t.min) === false; }
  function isOpenKnown(v, t) { return window.PintuHours.isOpenAt(v.hours, t.dow, t.min) === true; }
  // Opening status for the card: {text, cls: 'open' | 'closed'}, or null when the hours are unknown.
  function hoursStatus(v, t) {
    var H = window.PintuHours, i = H.info(v.hours, t.dow, t.min);
    if (!i) return null;
    var text;
    if (t.isNow) text = H.describe(v.hours, t.dow, t.min).replace(/^Closed then/, 'Closed now').replace(/^Closed that day/, 'Closed today');
    else {
      var day = DAY_NAMES[t.dow], at = H.formatTime(t.min);
      if (i.open) text = 'Open at ' + at + ' ' + day + (i.always ? ' · 24 hours' : ' · until ' + i.closes);
      else text = 'Closed ' + day + ' ' + at + (i.opens ? ' · opens ' + i.opens : '');
    }
    return { text: text, cls: i.open ? 'open' : 'closed' };
  }
  function bookingLinksHTML(v, t) {
    var n = Math.min(20, Math.max(1, window.PintuApp.partySize()));
    var opentable = 'https://www.opentable.com/s?term=' + encodeURIComponent(v.name) + '&covers=' + n +
      '&dateTime=' + t.date + 'T' + t.time + '&latitude=' + v.lat + '&longitude=' + v.lon;
    var resy = 'https://resy.com/cities/new-york-ny/search?query=' + encodeURIComponent(v.name) +
      '&date=' + t.date + '&seats=' + n;
    return '<a href="' + esc(opentable) + '" target="_blank" rel="noopener" title="Search OpenTable for a table">OpenTable</a>' +
      '<a href="' + esc(resy) + '" target="_blank" rel="noopener" title="Search Resy for a table">Resy</a>';
  }
  // Card top: the place's own photo (its website's share image) when we have
  // one, otherwise its cuisine set large on a tinted panel. Broken photos fall
  // back to the panel (see the 'error' listener below).
  var ART_TINTS = ['coral', 'gold', 'blue', 'pink', 'green'];
  function venueArtOpen(v) {
    var label = cuisineText(v);
    var art = window.PintuArt ? window.PintuArt.forVenue(v) : null;
    var tint;
    if (art) {
      tint = art.tint;
    } else {
      var h = 0;
      for (var i = 0; i < label.length; i++) h = (h * 31 + label.charCodeAt(i)) >>> 0;
      tint = ART_TINTS[h % ART_TINTS.length];
    }
    var g = !v.image && S.gphoto ? S.gphoto[v.id] : null;
    var img = v.image || (g && g.uri) || '';
    return '<div class="venue-art tint-' + tint + (img ? ' has-photo' : '') + '"' +
      (!v.image && !g && v.lat && googlePhotosOn() ? ' data-gphoto="' + esc(v.id) + '"' : '') + '>' +
      (art ? art.svg : '') +
      '<span class="art-word" aria-hidden="true">' + esc(label) + '</span>' +
      (img ? '<img class="venue-photo" src="' + esc(img) + '" alt="" decoding="async" referrerpolicy="no-referrer">' : '') +
      (g && g.uri ? '<span class="photo-credit">' + (g.author ? esc(g.author) + ' · ' : '') + 'Google Maps</span>' : '');
  }

  // The art for a card peeking out behind the top one: the same picture, with the text,
  // the Google Maps lookup and the photo credit left out.
  function peekArtHTML(v) {
    return venueArtOpen(v)
      .replace(/ data-gphoto="[^"]*"/, '')
      .replace(/<span class="art-word"[^>]*>[^<]*<\/span>/, '')
      .replace(/<span class="photo-credit">[^<]*<\/span>/, '') + '</div>';
  }

  // Loading placeholders: grey shimmer blocks in place of the screen's content. The label is
  // read out to screen readers only.
  function skeletonHTML(kind, label) {
    var body = kind === 'spots'
      ? '<div class="skel skel-map"></div><div class="skel skel-card"></div><div class="skel skel-line"></div>'
      : '<div class="skel skel-card"></div><div class="skel skel-line"></div><div class="skel skel-line short"></div>';
    return '<div class="skel-wrap" role="status" aria-busy="true"><span class="skel-sr">' + esc(label) + '</span>' + body + '</div>';
  }
  function skeletonScreen(route) {
    var head = topbar(route === 'spots' ? 'Meetup spots' : 'Pick a spot', roomHeaderBack(route === 'food' ? '/spots' : ''), roomHeaderRight());
    return '<main class="screen">' + head + '<div class="content">' +
      skeletonHTML(route === 'spots' ? 'spots' : 'deck', route === 'spots' ? 'Loading spots…' : 'Loading places…') + '</div></main>';
  }

  // Cards without their own photo ask our server (/api/photo, Google Places)
  // for one, only when the card is on top. Each photo costs a little, so each
  // place is asked once per visit and a visit asks at most 60 times.
  var gphotoAsked = 0;
  function googlePhotosOn() {
    return !!(window.PINTU_CONFIG && window.PINTU_CONFIG.GOOGLE_PHOTOS);
  }
  function fillGooglePhotos() {
    if (!googlePhotosOn()) return;
    var art = $app.querySelector('.venue-card .venue-art[data-gphoto], .plan-hero .venue-art[data-gphoto]');
    if (!art || gphotoAsked >= 60) return;
    var id = art.getAttribute('data-gphoto');
    S.gphoto = S.gphoto || {};
    if (S.gphoto[id]) return;
    var list = S.venues[spotKey()] || [], v = list.find(function (x) { return x.id === id; });
    if (!v) return;
    S.gphoto[id] = { pending: true };
    gphotoAsked++;
    fetch('api/photo?name=' + encodeURIComponent(v.name) + '&lat=' + v.lat + '&lon=' + v.lon)
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; })
      .then(function (d) {
        S.gphoto[id] = d && d.uri ? d : { none: true };
        var still = $app.querySelector('.venue-art[data-gphoto="' + id + '"]');
        if (!still || !d || !d.uri) return;
        still.removeAttribute('data-gphoto');
        still.classList.add('has-photo');
        still.insertAdjacentHTML('beforeend', '<img class="venue-photo" src="' + esc(d.uri) + '" alt="" decoding="async" referrerpolicy="no-referrer">' +
          '<span class="photo-credit">' + (d.author ? esc(d.author) + ' · ' : '') + 'Google Maps</span>');
      });
  }
  // Only http(s) links from place data make it into an href.
  function safeUrl(u) { return Places.safeUrl(u); }
  function venueSiteLinks(v) {
    var book = safeUrl(v.book), site = safeUrl(v.website);
    if (book && !Places.isBookingUrl(book)) { if (!site) site = book; book = ''; }
    if (book) {
      var host = '';
      try { host = new URL(book).hostname; } catch (e) { /* keep generic label */ }
      var name = /resy/.test(host) ? 'Resy' : /opentable/.test(host) ? 'OpenTable' : /tock/.test(host) ? 'Tock'
        : /sevenrooms/.test(host) ? 'SevenRooms' : 'Book';
      return '<a href="' + esc(book) + '" target="_blank" rel="noopener">Reserve' + (name === 'Book' ? '' : ' · ' + name) + '</a>' +
        (site && site !== book ? '<a href="' + esc(site) + '" target="_blank" rel="noopener">Website</a>' : '');
    }
    return site ? '<a href="' + esc(site) + '" target="_blank" rel="noopener">Website</a>' : '';
  }

  // Food filter: 'all' (meals only: no cafés/dessert), 'g:<group>' or 's:<asian sub-group>',
  // plus an independent "Open then" toggle (S.foodOpen) when places have hours.
  function matchesFood(v, filter, t) {
    var leaf = v.group || Places.groupOf(v.cuisine, v.kind), top = Places.topGroup(leaf);
    if (S.foodOpen && isClosedAt(v, t)) return false;
    if (filter.indexOf('g:') === 0) return top === filter.slice(2);
    if (filter.indexOf('s:') === 0) return leaf === filter.slice(2);
    return !Places.NOT_MEALS[top];
  }
  function foodFiltersHTML(list, filter) {
    var chip = function (key, label, pressed, n) {
      return '<button class="chip" type="button" data-act="food-filter" data-f="' + esc(key) + '" aria-pressed="' + pressed + '">' +
        esc(label) + (n ? ' <span class="chip-n num">' + n + '</span>' : '') + '</button>';
    };
    var leafN = {}, topN = {};
    (list || []).forEach(function (v) {
      var leaf = v.group || Places.groupOf(v.cuisine, v.kind), top = Places.topGroup(leaf);
      leafN[leaf] = (leafN[leaf] || 0) + 1; topN[top] = (topN[top] || 0) + 1;
    });
    // Which top group is open: 'g:asian' itself, or the parent of 's:korean'.
    var openTop = filter.indexOf('g:') === 0 ? filter.slice(2) : filter.indexOf('s:') === 0 ? Places.topGroup(filter.slice(2)) : '';
    // First row: All, Open then, the 5 biggest groups here, then More ▾. The
    // selected group always stays in the first row (it takes the last top slot).
    var groups = Places.GROUPS.filter(function (g) { return (topN[g.id] || 0) >= 3; });
    var ranked = groups.slice().sort(function (x, y) { return (topN[y.id] || 0) - (topN[x.id] || 0) || groups.indexOf(x) - groups.indexOf(y); });
    var top = ranked.slice(0, 5), rest = ranked.slice(5);
    var sel = ranked.filter(function (g) { return g.id === openTop; })[0];
    if (sel && top.indexOf(sel) < 0) { rest.unshift(top.pop()); top.push(sel); rest = rest.filter(function (g) { return g !== sel; }); }
    var gchip = function (g) { return chip('g:' + g.id, g.label, openTop === g.id, topN[g.id]); };
    var more = !!S.foodMore && rest.length > 0;
    var row = chip('all', 'All', filter === 'all') +
      ((list || []).some(function (v) { return v.hours; }) ? chip('open', 'Open then', !!S.foodOpen) : '') +
      top.map(gchip).join('') +
      (rest.length ? '<button class="chip chip-more" type="button" data-act="food-more" aria-expanded="' + more + '">' +
        (more ? 'Less ▴' : 'More ▾') + '</button>' : '') +
      (more ? rest.map(gchip).join('') : '');
    var sub = '';
    var group = Places.GROUPS.filter(function (g) { return g.id === openTop && g.subs; })[0];
    if (group) {
      sub = '<div class="filters sub" role="group" aria-label="' + esc(group.label) + '">' +
        chip('g:' + group.id, 'All ' + group.label, filter === 'g:' + group.id) +
        group.subs.filter(function (k) { return leafN[k]; }).map(function (k) {
          return chip('s:' + k, Places.SUB_LABEL[k], filter === 's:' + k, leafN[k]);
        }).join('') + '</div>';
    }
    return '<div class="filters" role="group" aria-label="Filter places">' + row + '</div>' + sub;
  }

  // Swipe screen v2: one strip shows the active filter and a Filters button. The chips
  // themselves (foodFiltersHTML) live in a bottom sheet, so their click handlers stay the same.
  function filterLabel(filter) {
    if (filter.indexOf('g:') === 0) {
      var g = Places.GROUPS.filter(function (x) { return x.id === filter.slice(2); })[0];
      return g ? g.label : 'All';
    }
    if (filter.indexOf('s:') === 0) return Places.SUB_LABEL[filter.slice(2)] || 'All';
    return 'All';
  }
  function filterBarHTML(list, filter, t) {
    var n = list ? list.filter(function (v) { return matchesFood(v, filter, t); }).length : 0;
    var active = (filter !== 'all' ? 1 : 0) + (S.foodOpen ? 1 : 0);
    var now = esc(filterLabel(filter)) + (list ? ' <span class="chip-n num">' + n + '</span>' : '') + (S.foodOpen ? ' · Open then' : '');
    return '<div class="filter-bar">' +
      '<span class="chip on filter-now" aria-label="Showing ' + esc(filterLabel(filter)) + ', ' + n + ' places' + (S.foodOpen ? ', open then' : '') + '">' + now + '</span>' +
      '<button class="chip filter-open" type="button" data-act="filters-open" aria-haspopup="dialog"' +
        (active ? ' aria-label="Filters, ' + active + ' active"' : '') + '>Filters' +
        (active ? '<span class="filter-count num"> · ' + active + '</span>' : '') + '</button></div>';
  }
  function filterSheetHTML(list, filter) {
    return '<div class="sheet-backdrop" data-act="filters-close" aria-hidden="true"></div>' +
      '<div class="filter-sheet" role="dialog" aria-modal="true" aria-labelledby="filterSheetTitle">' +
        '<div class="sheet-grab" aria-hidden="true"></div>' +
        '<div class="sheet-head"><h2 id="filterSheetTitle">Filters</h2>' +
          '<button class="sheet-x" type="button" data-act="filters-close" aria-label="Close filters">' + icon('x') + '</button></div>' +
        '<div class="sheet-body">' + foodFiltersHTML(list, filter) + '</div>' +
      '</div>';
  }
  function closeFilters() {
    S.filtersOpen = false; S.filterFocus = 'button';
    render();
  }

  // One place for every vote: buttons, swipes and arrow keys. Optimistic, so the
  // next card shows at once; the store is updated in the background.
  async function castVote(venueId, vote) {
    if (!S.me || !S.code || !S.data || !S.data.room.meet) return;
    var venue = (S.venues[spotKey()] || []).find(function (x) { return x.id === venueId; });
    if (!venue) return;
    haptic('light');
    S.pickId = null;
    undoStack.push({ code: S.code, me: S.me, venueId: venue.id, vote: vote, name: venue.name });
    if (undoStack.length > 100) undoStack.shift();
    S.data.votes = (S.data.votes || []).filter(function (x) { return !(x.person_id === S.me && x.venue_id === venue.id); })
      .concat([{ person_id: S.me, venue_id: venue.id, venue: venue, vote: vote }]);
    render();
    try { await storeFor(S.code).vote(S.code, S.me, venue, vote); } catch (err) { fail(err); refresh(); }
  }

  // Fly the card off-screen (dir +1 = yes, -1 = pass), then vote.
  function throwCard(card, dir) {
    var venueId = card.dataset.vid;
    throwing = true;
    if (reducedMotion()) return finishThrow(venueId, dir);
    card.style.transition = 'transform ' + THROW_MS + 'ms ease-in, opacity ' + THROW_MS + 'ms ease-in';
    card.style.transform = 'translateX(' + dir * (window.innerWidth + 200) + 'px) rotate(' + dir * 20 + 'deg)';
    card.style.opacity = '0';
    setTimeout(function () { finishThrow(venueId, dir); }, THROW_MS);
  }
  function finishThrow(venueId, vote) {
    throwing = false;
    castVote(venueId, vote);
  }
  // Snap a card that was let go too early back into place.
  function springBack(card) {
    card.querySelectorAll('.stamp').forEach(function (s) { s.style.opacity = ''; });
    card.style.transition = 'transform ' + SPRING_MS + 'ms ease-out';
    card.style.transform = '';
    setTimeout(function () { card.style.transition = ''; flush(); }, reducedMotion() ? 0 : SPRING_MS);
  }

  $app.addEventListener('pointerdown', function (e) {
    if (drag || throwing) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target.closest('a, button, input, select, textarea')) return;   // links and buttons keep working
    var card = e.target.closest('.venue-card');
    if (!card) return;
    drag = { card: card, id: e.pointerId, x0: e.clientX, lastX: e.clientX, lastT: e.timeStamp, dx: 0, vel: 0, moved: false };
    try { card.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
  });
  $app.addEventListener('pointermove', function (e) {
    var d = drag;
    if (!d || e.pointerId !== d.id) return;
    var dx = e.clientX - d.x0, dt = e.timeStamp - d.lastT;
    if (dt > 0) { d.vel = (e.clientX - d.lastX) / dt; d.lastX = e.clientX; d.lastT = e.timeStamp; }
    if (!d.moved && Math.abs(dx) < 6) return;   // a tap, not a swipe
    d.moved = true; d.dx = dx;
    d.card.classList.add('dragging');
    d.card.style.transform = 'translateX(' + dx + 'px) rotate(' + (dx / 15) + 'deg)';
    var share = Math.min(1, Math.abs(dx) / SWIPE_PX);
    d.card.querySelector('.stamp.yes').style.opacity = dx > 0 ? share : 0;
    d.card.querySelector('.stamp.no').style.opacity = dx < 0 ? share : 0;
  });
  function endDrag(e) {
    var d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    d.card.classList.remove('dragging');
    if (!d.moved) return flush();
    // A release after a pause isn't a flick, however fast the drag was before it.
    var vel = e.timeStamp - d.lastT > 80 ? 0 : d.vel;
    var flick = Math.abs(vel) > FLICK_PX_PER_MS && (vel > 0) === (d.dx > 0);
    if (e.type === 'pointerup' && (Math.abs(d.dx) > SWIPE_PX || flick)) throwCard(d.card, d.dx > 0 ? 1 : -1);
    else springBack(d.card);
  }
  $app.addEventListener('pointerup', endDrag);
  // Arrow keys vote from the card or the deck buttons: Left = pass, Right = like.
  $app.addEventListener('keydown', function (e) {
    if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!e.target.closest || !e.target.closest('.venue-card, .round-controls')) return;
    var card = $app.querySelector('.venue-card');
    if (!card || drag || throwing) return;
    e.preventDefault();
    throwCard(card, e.key === 'ArrowRight' ? 1 : -1);
  });
  $app.addEventListener('pointercancel', endDrag);

  function renderFood() {
    var meet = S.data.room.meet, t = hangoutTime();
    var head = topbar('Pick a spot', roomHeaderBack('/spots'), '<span class="slot" id="foodCount"></span>');
    if (!meet) {
      return show('<main class="screen">' + head + '<div class="content"><div class="panel"><div class="empty">Choose where to meet first, then everyone swipes on places nearby.</div>' +
        '<a class="btn btn-outline btn-block" href="#/r/' + esc(S.code) + '/spots">Pick a meetup spot</a></div></div></main>');
    }
    var key = spotKey();
    var list = S.venues[key];
    if (!list && !S.venueLoading && !S.venueError) loadVenues(key, meet);

    if (list && S.me) seedDemoVotes(key, list, t);
    // A locked plan shows the ticket alone; "See other places" (S.planPeek) brings back the deck.
    if (currentPlan() && !S.planPeek) return renderTicket(meet);
    var tally = voteTally(), total = peopleList().length;
    var myVotes = {};
    (S.data.votes || []).forEach(function (v) { if (v.person_id === S.me) myVotes[v.venue_id] = v.vote; });
    var filter = S.foodFilter || 'all';
    var filters = filterBarHTML(list, filter, t);

    var body = '';
    var seen = 0, card = '', queue = null, deckTotal = 0, deckSeen = 0;
    if (S.venueError) {
      body = '<div class="error">' + esc(S.venueError) + '</div><button class="btn btn-outline btn-block" type="button" data-act="retry">Try again</button>';
    } else if (!list) {
      body = skeletonHTML('deck', 'Finding places near ' + meet.name + '…');
    } else if (!S.me) {
      body = '<div class="panel"><div class="empty">Join the meetup to vote on places.</div><a class="btn btn-outline btn-block" href="#/r/' + esc(S.code) + '">Join the meetup</a></div>';
    } else {
      seen = list.filter(function (v) { return myVotes[v.id] !== undefined; }).length;
      queue = list.filter(function (v) { return myVotes[v.id] === undefined && matchesFood(v, filter, t); });
      // Places friends already liked come first, so the group converges on a match;
      // the list is already photo-first and by distance, which each tier keeps.
      var friendLiked = function (v) { return tally[v.id] ? tally[v.id].yes.filter(function (id) { return id !== S.me; }).length : 0; };
      queue = queue.filter(friendLiked).concat(queue.filter(function (v) { return !friendLiked(v); }));
      // Places that are closed at the planned time go to the back; the rest keep their order.
      queue = queue.filter(function (v) { return !isClosedAt(v, t); }).concat(queue.filter(function (v) { return isClosedAt(v, t); }));
      // With "Open then" on, places known to be open come before ones whose hours we don't know.
      if (S.foodOpen) queue = queue.filter(function (v) { return isOpenKnown(v, t); }).concat(queue.filter(function (v) { return !isOpenKnown(v, t); }));
      // The counter covers the places this filter shows, not the whole list.
      deckTotal = list.filter(function (v) { return matchesFood(v, filter, t); }).length;
      deckSeen = deckTotal - queue.length;
      var picked = S.pickId && queue.find(function (v) { return v.id === S.pickId; });
      if (picked) queue = [picked].concat(queue.filter(function (v) { return v.id !== picked.id; }));
      if (queue.length) {
        var v = queue[0], walk = mins(window.PintuSubway.walkSec(v.meters));
        var status = hoursStatus(v, t);
        var liked = friendLiked(v);
        var reserve = RESERVABLE[v.kind];
        card = '<article class="venue-card" tabindex="0" aria-label="' + esc(v.name) + '" data-vid="' + esc(v.id) + '">' +
          '<span class="stamp yes" aria-hidden="true">YES</span><span class="stamp no" aria-hidden="true">PASS</span>' +
          venueArtOpen(v) +
            (status ? '<span class="pill-tl ' + (status.cls === 'open' ? 'open' : 'closed') + '">' + esc(status.text) + '</span>' : '') +
            '<span class="pill-tr num">' + walk + ' min walk</span></div>' +
          '<div class="venue-overlay">' +
            '<div class="eyebrow-c">' + esc(cuisineText(v)) + '</div>' +
            '<h2>' + esc(v.name) + '</h2>' +
            '<div class="sub">' + (v.address ? esc(v.address) + ' · near ' + esc(meet.name) : esc(walk + ' min walk from ' + meet.name)) + '</div>' +
            '<div class="venue-tags">' +
              (liked ? '<span class="tag-liked">' + icon('heart', 'sm') + liked + (liked === 1 ? ' friend' : ' friends') + ' liked this</span>' : '') +
              (v.adults ? '<span>21+</span>' : '') +
              (v.grade ? '<span>Grade ' + esc(v.grade) + '</span>' : '') +
              (reserve && v.src !== 'nyc' ? '<span>Takes reservations</span>' : '') +
              (safeUrl(v.website) && v.src !== 'nyc' ? '<span>Has a website</span>' : '') + '</div>' +
          '</div></article>';
        // Map and booking/website links sit under the card, not on it.
        var links = '<a href="' + esc(Places.googleMapsLink(v)) + '" target="_blank" rel="noopener">Map</a>' +
          (v.src === 'nyc' ? venueSiteLinks(v)
            : (reserve ? bookingLinksHTML(v, t) : (safeUrl(v.website) ? '<a href="' + esc(safeUrl(v.website)) + '" target="_blank" rel="noopener">Website</a>' : '')));
        // The card behind the top one shows the NEXT place's picture (no text, no photo lookup).
        var peek = queue[1] ? '<div class="stack-back b1 peek" aria-hidden="true">' + peekArtHTML(queue[1]) + '</div>' : '<div class="stack-back b1"></div>';
        body = '<div class="deck"><div class="stack-wrap"><div class="stack-back b2"></div>' + peek + card + '</div>' +
          '<div class="venue-links">' + links + '</div>' +
          '<div class="round-controls">' + undoButtonHTML('round-btn undo') +
            '<button class="round-btn skip" type="button" data-act="vote" data-v="' + esc(v.id) + '" data-vote="-1" aria-label="Pass on ' + esc(v.name) + '">' + icon('x') + '</button>' +
            '<button class="round-btn dice" type="button" data-act="dice" aria-label="Pick a random place for me">' + icon('dice') + '</button>' +
            '<button class="round-btn like" type="button" data-act="vote" data-v="' + esc(v.id) + '" data-vote="1" aria-label="I\'d go to ' + esc(v.name) + '">' + icon('heart') + '</button>' +
          '</div></div>' +
          '<p class="footer-note" style="margin-top:0">A place everyone who has swiped likes becomes a match.<span class="kbd-hint"> Undo: Backspace.</span></p>';
      } else {
        body = '<div class="panel"><div class="empty">' + (filter === 'all' && !S.foodOpen ? 'You\'ve seen all the places near ' + esc(meet.name) + '.' : 'No more places match this filter.') +
          '</div>' + (lastUndo() ? undoButtonHTML('btn btn-outline btn-block', true) : '') + (S.venueRadius < 1000 && !(list[0] && list[0].src === 'nyc') ? '<button class="btn btn-outline btn-block" type="button" data-act="wider">Show places a bit farther away</button>' : '') +
          (filter !== 'all' || S.foodOpen ? '<button class="btn btn-outline btn-block" type="button" data-act="food-filter" data-f="reset">Show all places</button>' : '') + '</div>';
      }
    }

    var picks = Object.keys(tally).map(function (id) { return tally[id]; })
      .filter(function (p) { return p.yes.length; })
      .sort(function (a, b) { return b.yes.length - a.yes.length || a.no.length - b.no.length; }).slice(0, 8);
    var matches = roomMatches(tally), plan = currentPlan(), nVoters = roomVoters().length;
    var celebrate = list && !plan ? celebrationFor(matches) : null;
    var picksHTML = (matches.length && !plan ? matchBannerHTML(matches[0]) : '') + (!picks.length ? '<div class="empty">Places someone likes will show up here.</div>' :
      '<div class="group-picks">' + picks.map(function (p) {
        var closed = isClosedAt(p.venue, t), all = nVoters >= 2 && p.yes.length === nVoters, isPlan = plan && plan.venueId === String(p.id);
        return '<div class="pick"><span class="count num' + (all ? ' all' : '') + '">' + p.yes.length + '</span>' +
          '<div class="pname">' + esc(p.venue.name) + (closed ? ' <span class="closed-tag">Closed then</span>' : '') +
            '<div class="likes">' + esc(p.yes.map(personName).join(', ')) + (all ? (nVoters === total ? ' — everyone' : ' — every voter') : '') + '</div></div>' +
          '<a class="btn btn-sm btn-outline-quiet" target="_blank" rel="noopener" href="' + esc(Places.googleMapsLink(p.venue)) + '" aria-label="Map of ' + esc(p.venue.name) + '">Map</a>' +
          (isPlan ? '<span class="plan-tag">' + icon('check', 'sm') + 'Plan</span>'
            : '<button class="btn btn-sm btn-primary" type="button" data-act="lock-plan" data-v="' + esc(p.id) + '" aria-label="Go here: lock in ' + esc(p.venue.name) + '">Go here</button>') +
          '</div>';
      }).join('') + '</div>');

    // Keep keyboard focus on the same control across the redraw (the old nodes are
    // replaced): the card, or a deck button found again by its data-act / data-vote.
    var ae = document.activeElement, keepFocus = null;
    if (ae && $app.contains(ae)) {
      if (ae.classList.contains('venue-card')) keepFocus = '.venue-card';
      else if (ae.closest('.round-controls')) keepFocus = '.round-controls [data-act="' + ae.dataset.act + '"]' + (ae.dataset.vote ? '[data-vote="' + ae.dataset.vote + '"]' : '');
      else if (ae.dataset.act === 'undo') keepFocus = '[data-act="undo"]';
      else if (ae.closest && ae.closest('.filter-sheet')) {
        keepFocus = ae.classList.contains('sheet-x') ? '.filter-sheet .sheet-x'
          : ae.dataset.f ? '.filter-sheet [data-f="' + ae.dataset.f + '"]' : '.filter-sheet [data-act="food-more"]';
      }
    }
    if (!keepFocus && S.filtersOpen) keepFocus = '.filter-sheet .sheet-x';
    var wasOpen = !!$app.querySelector('.match-overlay');
    if (celebrate && !wasOpen) haptic('success');
    var sheet = S.filtersOpen ? filterSheetHTML(list, filter) : '';
    var peekBack = S.planPeek && plan ? '<button class="plan-back" type="button" data-act="plan-back">Back to the plan</button>' : '';
    show('<main class="screen">' + head + '<div class="content">' + peekBack + planCardHTML() + voteProgressHTML(list) + filters + body +
      '<h3 class="section-label" style="margin-top:6px">Group picks</h3>' + picksHTML + '</div></main>' +
      sheet + (celebrate ? matchCelebrationHTML(celebrate) : ''));
    if (celebrate) {
      keepFocus = false;
      // Focus the dialog when it first appears, and again after a redraw while open if focus
      // fell to <body> (the old nodes were replaced), or a store write re-render happened first.
      var mc = $app.querySelector('.match-card'), fa = document.activeElement;
      if (mc && (!wasOpen || !fa || fa === document.body || !mc.contains(fa))) mc.focus({ preventScroll: true });
    }
    fillGooglePhotos();
    // Redraws reset the scrollable chip rows; bring the selected chip back into view.
    $app.querySelectorAll('.filters').forEach(function (row) {
      var on = row.querySelector('[aria-pressed="true"]');
      if (on && on.offsetLeft + on.offsetWidth > row.clientWidth) row.scrollLeft = on.offsetLeft - 16;
    });
    var count = $('#foodCount');
    if (count && list && S.me) count.textContent = Math.min(deckSeen + 1, deckTotal) + ' / ' + deckTotal;
    if (keepFocus) {
      var c = $app.querySelector(keepFocus);
      if (c && c.disabled) c = null;   // e.g. Undo with nothing left to undo
      c = c || (S.filtersOpen ? null : $app.querySelector('.venue-card')) || $app.querySelector('.content .panel button, .content .panel a');
      if (!c) { c = $app.querySelector('.content .empty'); if (c) c.tabIndex = -1; }
      if (c) c.focus({ preventScroll: true });
    }
    // Opening or closing the sheet moves focus into it, or back to its Filters button.
    if (S.filterFocus) {
      var fb = S.filtersOpen ? $app.querySelector('.filter-sheet .sheet-x') : $app.querySelector('.filter-bar .filter-open');
      if (fb) fb.focus({ preventScroll: true });
      S.filterFocus = null;
    }
    // Tell screen readers when the top card changes (#app itself is not a live region).
    if (list && S.me) {
      var nowVid = queue && queue.length ? queue[0].id : null;
      if (S.deckVid !== undefined && nowVid !== S.deckVid) {
        announce(nowVid ? 'Next: ' + queue[0].name + ', ' + cuisineText(queue[0]) + ', ' +
          mins(window.PintuSubway.walkSec(queue[0].meters)) + ' min walk' : 'No more places');
      }
      S.deckVid = nowVid;
    }
  }

  // Demo room: the three made-up friends have already liked the first two cards of the
  // "All" deck at whichever stop was chosen, so your first YES makes a match.
  function seedDemoVotes(key, list, t) {
    if (!isDemo(S.code)) return;
    var friends = (S.data.room.demoFriends || []).filter(function (id) { return personIndex(id) >= 0; });
    S.demoSeeded = S.demoSeeded || {};
    if (!friends.length || S.demoSeeded[S.code + ':' + key]) return;
    S.demoSeeded[S.code + ':' + key] = true;
    var inList = {};
    list.forEach(function (v) { inList[v.id] = true; });
    var already = (S.data.votes || []).some(function (v) { return friends.indexOf(v.person_id) >= 0 && inList[v.venue_id]; });
    if (already) return;
    var deck = list.filter(function (v) { return matchesFood(v, 'all', t); });
    deck = deck.filter(function (v) { return !isClosedAt(v, t); }).concat(deck.filter(function (v) { return isClosedAt(v, t); }));
    deck.slice(0, 2).forEach(function (venue) {
      friends.forEach(function (pid) {
        S.data.votes = (S.data.votes || []).concat([{ room_code: S.code, person_id: pid, venue_id: venue.id, venue: venue, vote: 1 }]);
        localStore.vote(S.code, pid, venue, 1).catch(fail);
      });
    });
  }

  function undoButtonHTML(cls, withText) {
    var e = lastUndo();
    var label = e ? 'Undo ' + (e.vote > 0 ? 'like' : 'pass') + ' on ' + e.name : 'Undo last vote (nothing to undo)';
    return '<button class="' + cls + '" type="button" data-act="undo" aria-label="' + esc(label) + '" title="Undo (Backspace)"' + (e ? '' : ' disabled') + '>' +
      icon('undo') + (withText ? 'Undo last vote' : '') + '</button>';
  }

  // Friendly cuisine name for a card ("Sandwiches", not "SOUPS/SALADS/SANDWICHES").
  function cuisineText(v) {
    return Places.cuisineLabel(v.cuisine) || labelFor(v.kind);
  }
  function labelFor(kind) {
    return { restaurant: 'Restaurant', fast_food: 'Quick bite', food_court: 'Food hall', bar: 'Bar', pub: 'Pub',
      biergarten: 'Beer garden', cafe: 'Café', ice_cream: 'Dessert', fun: 'Night out' }[kind] || 'Place';
  }

  async function loadVenues(key, meet) {
    S.venueLoading = true;
    try {
      var list = await Places.venues(meet.lat, meet.lon, S.venueKind || 'food', S.venueRadius, meet.station);
      S.venues[key] = list;
      S.venueError = '';
    } catch (err) {
      S.venueError = err.message;
    }
    S.venueLoading = false;
    if (S.data && S.route === 'food') render();
  }

  // ------------------------------------------------------------ room code + members
  function renderShare() {
    var room = S.data.room, people = peopleList(), ready = people.filter(function (p) { return p.origin; }).length;
    var total = people.length, matches = roomMatches(), plan = currentPlan();
    var html = '<main class="screen">' + topbar('Meetup room', roomHeaderBack(''), '<span class="slot"></span>') +
      '<div class="content">' + planCardHTML() +
      '<section class="code-card" aria-label="Room code">' +
        '<div class="top"><span class="label">Room code</span>' +
          '<span class="live">' + (storeFor(S.code).mode === 'cloud' ? '<span class="live-dot" aria-hidden="true"></span>Live' : 'This browser') + '</span></div>' +
        '<div class="code num">' + esc(room.code) + '</div>' +
        '<div class="actions">' +
          '<button class="btn btn-light" type="button" data-act="copy-link" aria-live="polite">' + icon('share', 'sm') + 'Copy invite link</button>' +
          '<button class="btn btn-glass" type="button" data-act="share">Share…</button>' +
        '</div></section>' +
      (store.mode === 'local' && !isDemo(S.code) ? '<div class="notice">Local demo mode: this room lives in this browser only. Add Supabase keys in <code>js/config.js</code> to share across phones.</div>' : '') +
      '<section class="panel members" style="padding:6px 16px" aria-labelledby="inRoom">' +
        '<div class="members-head"><h2 class="heading-sm" id="inRoom">In this room</h2>' +
        '<span class="caption num">' + ready + ' of ' + total + ' ready</span></div>' +
        (people.length ? people.map(function (p, i) {
          var mine = p.id === S.me;
          return '<div class="member">' + avatar(p, i, 'lg') +
            '<div class="who"><span class="n">' + esc(p.name) + (mine ? '<span class="tag-you">You</span>' : '') + '</span>' +
            (p.origin ? '<span class="s">' + esc(p.origin.label) + '</span>' : '<span class="s wait">Adding a starting point…</span>') + '</div>' +
            (p.origin ? '<span class="tick">' + '<svg class="icon sm" viewBox="0 0 24 24" aria-label="Ready" role="img">' + ICON.check + '</svg></span>' : '') + '</div>';
        }).join('') : '<div class="empty">Nobody yet.</div>') +
      '</section>' +
      (matches.length && !plan
        ? matchBannerHTML(matches[0], '#/r/' + esc(S.code) + '/food') +
          '<a class="btn btn-outline btn-block" data-act="match-split" href="' + ledgerHref() + '">' + icon('dollar', 'sm') + 'Split the bill</a>'
        : '') +
      '<a class="btn btn-primary btn-lg btn-block" href="#/r/' + esc(S.code) + '/spots">Find meetup spots</a>' +
      '<a class="room-settings-link" href="#/r/' + esc(S.code) + '/settings">Room settings</a>' +
      '</div></main>';
    show(html);
  }

  // ------------------------------------------------------------ room settings
  // Everyone sees the code and the info rows. The organizer (this device holds the token) also sees the
  // organizer link and the delete button. Nothing here changes what other people can see or do, except delete.
  function renderSettings() {
    var room = S.data.room, cloud = storeFor(S.code).mode === 'cloud', admin = getAdmin(S.code);
    document.title = 'Room settings · OurStop';
    var html = '<main class="screen">' + topbar('Room settings', roomHeaderBack(''), '<span class="slot"></span>') +
      '<div class="content">' +
      '<section class="code-card" aria-label="Room code">' +
        '<div class="top"><span class="label">Room code</span></div>' +
        '<div class="code num">' + esc(room.code) + '</div>' +
        '<p class="settings-note">Anyone with this link can join and vote.</p>' +
      '</section>' +
      '<section class="panel settings-info" aria-label="Room details">' +
        '<div class="info-row"><h2 class="heading-sm">Starting points</h2>' +
          '<p class="small muted">Others see the label you picked: a station, or the address you chose. Pick a station to keep it general.</p></div>' +
        (cloud ? '<div class="info-row"><h2 class="heading-sm">Auto-delete</h2>' +
          '<p class="small muted">This room deletes itself 90 days after the last activity.</p></div>' : '') +
      '</section>' +
      (admin
        ? '<section class="panel settings-organizer" aria-labelledby="orgTitle">' +
            '<h2 class="heading-sm" id="orgTitle">Your organizer link</h2>' +
            '<p class="small muted">Keep it private. It lets you manage this room from another phone.</p>' +
            '<button class="btn btn-outline btn-block" type="button" data-act="copy-organizer">' + icon('share', 'sm') + 'Copy organizer link</button>' +
            '<button class="btn btn-danger-outline btn-block" type="button" data-act="delete-room">Delete this room for everyone</button>' +
          '</section>'
        : '<p class="small muted settings-no-organizer">Only the person who made this room can delete it.</p>') +
      '</div></main>';
    show(html);
  }

  async function copyOrganizerLink(btn) {
    var admin = getAdmin(S.code);
    if (!admin) return;
    var url = location.origin + location.pathname + '#/r/' + S.code + '/settings?admin=' + admin;
    try {
      await navigator.clipboard.writeText(url);
      btn.innerHTML = icon('check', 'sm') + 'Copied';
      setTimeout(function () { if (btn.isConnected) btn.innerHTML = icon('share', 'sm') + 'Copy organizer link'; }, 2500);
    } catch (e) { prompt('Copy this organizer link. Keep it private:', url); }
  }

  async function deleteRoomNow() {
    var code = S.code, name = S.data.room.name, admin = getAdmin(code);
    if (!confirm('Delete ' + name + ' for everyone? This removes names, starting points, votes and the ledger.')) return;
    var ok = false;
    try { ok = await storeFor(code).deleteRoom(code, admin); }
    catch (err) { fail(err); return; }
    if (!ok) { toast('Only the organizer can delete this room.'); return; }
    forgetTrip(code);
    lsDel(adminKey(code));
    toast('Room deleted');
    location.hash = '#/trips';
  }

  // ------------------------------------------------------------ trip ledger
  // Stored in room.bill as {kind:'ledger', origin, expenses:[...], paid:{'fromId>toId': true}}.
  // origin is set once: 'ledger' when the room was created from the Trip ledger tool, 'meetup' when a
  // meetup room first records an expense ("Split the bill"). Saving never changes it, so a meetup
  // room stays a meetup. Rooms from before origin existed: a ledger with no meeting point is ledger-only.
  function billOrigin(room) { return Split.originOf(room); }   // pure, tested in tests/run.js
  function ledgerOf(room) {
    var b = room && room.bill;
    if (b && b.kind === 'ledger') return { expenses: b.expenses || [], paid: b.paid || {} };
    return { expenses: [], paid: {} };
  }
  function ledgerSettle() {
    var L = ledgerOf(S.data.room);
    return { L: L, r: Split.settle(L.expenses, peopleList().map(function (p) { return p.id; })) };
  }
  // The whole bill is one JSON column, so a plain write would overwrite whatever
  // someone else saved since we loaded. Minimum guard: re-read the room just
  // before writing and three-way merge (Split.mergeLedger: our base, our change,
  // the server's copy) so others' expenses, edits, deletions and paid ticks
  // survive. Saves from this browser run one at a time so each merges on top of
  // the previous write. Limitation: still read-then-write (a save landing in
  // between can be lost; same-expense edits are last-writer-wins). The proper
  // fix is a server-side merge RPC, which lives in the lockdown branch.
  var ledgerQueue = Promise.resolve();
  function saveLedger(next) {
    var code = S.code, room = S.data.room;
    var base = ledgerOf(room);
    var origin = billOrigin(room) || 'meetup';   // first expense in a meetup room
    var host = roomHostId(room);
    var local = { expenses: next.expenses || [], paid: next.paid || {} };
    room.bill = Object.assign({}, local, { kind: 'ledger', origin: origin }, host ? { hostId: host } : {});   // optimistic
    render();
    ledgerQueue = ledgerQueue.then(async function () {
      var fresh = null;
      try { fresh = await storeFor(code).load(code); } catch (err) { console.warn('ledger re-read failed', err); }
      var serverRoom = fresh && fresh.room;
      var merged = Split.mergeLedger(base, local, serverRoom ? ledgerOf(serverRoom) : null);
      var keepOrigin = (serverRoom && billOrigin(serverRoom)) || origin;
      var bill = Object.assign({}, merged, { kind: 'ledger', origin: keepOrigin }, host ? { hostId: host } : {});
      await storeFor(code).updateRoom(code, { bill: bill });
      if (S.code === code && S.data) { S.data.room.bill = bill; render(); }
    }).catch(function (err) { fail(err); if (S.code === code) refresh(); });
  }
  function nameOf(id) { return personName(id); }

  // Who made the room (stored as bill.hostId at creation). Rooms from before that have none:
  // anyone may remove anyone there, as before.
  function roomHostId(room) { return (room && room.bill && room.bill.hostId) || null; }
  // Only the host, or the person themselves, gets a × on a person. ledgerView: the ledger's People
  // tab, which (in old rooms) always showed ×; the meetup list never showed one on your own card.
  function canRemove(pid, ledgerView) {
    var host = roomHostId(S.data && S.data.room);
    if (!host) return ledgerView || pid !== S.me;   // rooms from before hosts were stored: unchanged
    return !!S.me && (pid === S.me || S.me === host);
  }

  // "Split the bill" from a match: name the ledger after the place and night, and start the first expense.
  function matchHandoff() {
    var room = S.data.room;
    var v = Split.roomVenue(S.data);   // the locked plan (room.meet.plan) if any, else the first match
    if (!v) { var m = roomMatches()[0]; v = m && m.venue && m.venue.name ? { name: m.venue.name } : null; }
    if (!v || ledgerOf(room).expenses.length) return;
    var t = hangoutTime(), d = new Date(t.date + 'T00:00:00Z');
    if (/['’]s meetup$/.test(room.name || '')) {   // still the default "<name>’s meetup"
      room.name = (v.name + ' · ' + DAY_NAMES[t.dow] + ' ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate()).slice(0, 60);
      storeFor(S.code).updateRoom(S.code, { name: room.name }).catch(fail);
    }
    S.ledgerTab = 'expenses';
    render();
    openExpenseDialog(null, { title: ('Dinner at ' + v.name).slice(0, 60), taxTip: true });
  }

  function allPaid(r, L) {
    return !!(r.transfers.length && r.transfers.every(function (t) { return L.paid[t.from + '>' + t.to]; }));
  }
  // Settle tab extras: ask the person who is owed for their Venmo, and celebrate when all is paid.
  function settleExtrasHTML(r, L) {
    var me = peopleList()[personIndex(S.me)], html = '';
    if (allPaid(r, L)) return '';
    var owedToMe = me && r.transfers.some(function (t) { return t.to === me.id && !L.paid[t.from + '>' + t.to]; });
    if (owedToMe && !me.venmo) {
      html += '<form class="venmo-ask" id="venmoAskForm"><div class="heading-sm">Add your Venmo so friends can pay you in one tap</div>' +
        '<div class="input-row"><label class="grow" style="display:block"><span class="sr">Your Venmo username</span>' +
        '<input class="input" data-venmo="' + esc(me.id) + '" placeholder="@username" autocomplete="off" autocapitalize="none" spellcheck="false"></label>' +
        '<button class="btn btn-primary" type="submit">Save</button></div></form>';
    }
    return html;
  }

  function renderLedgerNew() {
    document.title = 'Trip ledger · OurStop';
    show('<main class="screen">' + topbar('Trip ledger', '#/') +
      '<div class="content">' +
      '<section class="panel" aria-labelledby="ledgerNewTitle">' +
        '<div class="header-line"><span class="tile pink lg">' + icon('receipt') + '</span>' +
        '<div class="head-txt"><h2 class="heading-md" id="ledgerNewTitle">Start a trip ledger</h2>' +
        '<p>Everyone pays as you go. We\'ll track who owes whom and make settling up one tap.</p></div></div>' +
        '<form class="stack" id="ledgerNewForm">' +
          '<label class="field"><span class="caption">Trip name</span>' +
            '<input class="input" name="trip" maxlength="60" placeholder="Friday in K-town" required></label>' +
          '<label class="field"><span class="caption">Your name</span>' +
            '<input class="input" name="me" maxlength="40" placeholder="Your name" autocomplete="given-name" required value="' + esc(savedName()) + '"></label>' +
          '<button class="btn btn-primary btn-lg btn-block" type="submit">Start ledger</button>' +
        '</form></section>' +
      '</div></main>');
  }

  async function createLedgerFromForm(form) {
    var trip = form.trip.value.trim(), me = form.me.value.trim();
    if (!trip || !me) return;
    lsSet('pintu_name', me);
    var btn = form.querySelector('button'); btn.disabled = true;
    try {
      var admin = window.PintuStore.newAdminToken();
      var code = await store.createRoom(trip, admin);
      lsSet(adminKey(code), admin);
      var row = await store.addPerson(code, { name: me });
      setMe(code, row.id);
      await store.updateRoom(code, { bill: { kind: 'ledger', origin: 'ledger', expenses: [], paid: {}, hostId: row.id } });
      location.hash = '#/r/' + code + '/ledger';
    } catch (err) { fail(err); btn.disabled = false; }
  }

  function renderLedger() {
    var room = S.data.room, people = peopleList(), set = ledgerSettle(), L = set.L, r = set.r;
    // A brand-new ledger with just you: start on People so adding friends comes first.
    if (!S.ledgerTab && isLedgerRoom() && people.length < 2 && !L.expenses.length) S.ledgerTab = 'people';
    var tab = S.ledgerTab || 'expenses';
    document.title = room.name + ' · OurStop';
    var share = '<a class="back" href="#/r/' + esc(S.code) + '/room" aria-label="Share room" style="color:var(--ink)">' +
      '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + ICON.share + '</svg></a>';
    var tabs = [['people', 'People', people.length], ['expenses', 'Expenses', L.expenses.length], ['settle', 'Settle up', null]];
    var tabBtns = tabs.map(function (t, i) {
      var sel = tab === t[0];
      return '<button type="button" role="tab" id="tab-' + t[0] + '" aria-selected="' + sel + '" aria-controls="ledgerBody" data-act="ledger-tab" data-t="' + t[0] + '">' +
        '<span class="num-badge">' + (i + 1) + '</span>' + t[1] + '</button>';
    }).join('');

    var body = '';
    if (tab === 'people') {
      body = '<div class="list-card">' + (people.length ? people.map(function (p, i) {
        return '<div class="person-edit">' + avatar(p, i, 'lg') +
          '<div class="who"><span class="n">' + esc(p.name) + (p.id === S.me ? '<span class="tag-you">You</span>' : '') + '</span>' +
          '<label style="display:block"><span class="sr">Venmo username for ' + esc(p.name) + '</span>' +
          '<input class="input-inline venmo-input" style="background:var(--field);border:1px solid var(--line);border-radius:10px;padding:0 10px;height:38px;min-height:38px" ' +
          'data-venmo="' + esc(p.id) + '" value="' + esc(p.venmo ? '@' + p.venmo : '') + '" placeholder="Venmo @username (optional)" autocomplete="off"></label></div>' +
          (canRemove(p.id, true) ? '<button class="round-btn" style="width:40px;height:40px;border:0;background:none;color:var(--ink-soft);font-size:18px" type="button" data-act="ledger-remove" data-id="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '">×</button>' : '') +
          '</div>';
      }).join('') : '<div class="empty">Nobody yet.</div>') + '</div>' +
      (people.length < 2 ? '<div class="onboard-card"><p>Who\'s on this trip? Add names or <b>Invite friends</b>.</p>' +
        '<button class="btn btn-primary" type="button" data-act="invite">' + icon('share', 'sm') + 'Invite friends</button></div>' : '') +
      '<form class="add-friend-form" id="ledgerPersonForm"><label class="grow" style="display:block"><span class="sr">Name</span>' +
      '<input class="input" name="name" maxlength="40" placeholder="Add a name" autocomplete="off" required></label>' +
      '<button class="btn btn-primary" type="submit">Add</button></form>';
    } else if (tab === 'expenses') {
      var taxNote = L.expenses.some(function (e) { return e.taxTip; }) ? 'incl. ' + Split.NYC_TAX + '% NYC tax + tip' : '';
      body = '<div class="sec-head"><span>Expenses</span>' + (taxNote ? '<span class="sec-note">' + taxNote + '</span>' : '') + '</div>' +
      '<div class="list-card">' + (L.expenses.length ? L.expenses.map(function (e, i) {
        var total = Split.expenseTotal(e), n = (e.among || []).length;
        var tones = ['coral', 'blue', 'gold', 'pink'], orphan = r.orphaned.indexOf(e.id) >= 0;
        return '<button class="exp-row" type="button" data-act="edit-expense" data-id="' + esc(e.id) + '">' +
          '<span class="tile ' + tones[i % 4] + '">' + icon('dollar', 'sm') + '</span>' +
          '<span class="txt"><span class="t">' + esc(e.title) + '</span>' +
          '<span class="s">' + esc(nameOf(e.payerId)) + ' paid · split ' + n + ' way' + (n === 1 ? '' : 's') +
          (e.taxTip ? ' · incl. tax + ' + (e.tipPct == null ? 20 : e.tipPct) + '% tip' : '') + '</span>' +
          (orphan ? '<span class="s" style="color:var(--coral-ink)">Someone on this left the trip — tap to fix</span>' : '') + '</span>' +
          '<span class="amt">' + Split.money(total) + '</span></button>';
      }).join('') : '<div class="empty">No expenses yet. Add one as you pay.</div>') + '</div>' +
      '';
    } else {
      var done = allPaid(r, L);
      body = settleExtrasHTML(r, L) + settlePanelHTML(r, people, done) + (done ? '' : '<div class="list-card">' + people.map(function (p, i) {
        var net = r.balances[p.id] || 0;
        var cls = net > 0 ? 'in' : net < 0 ? 'out' : '';
        return '<div class="bal-row">' + avatar(p, i, 'lg') +
          '<div class="txt"><span class="n">' + esc(p.name) + '</span>' +
          '<span>' + (net > 0 ? 'is owed' : net < 0 ? 'owes' : 'all square') + '</span></div>' +
          '<span class="net ' + cls + '">' + (net === 0 ? '—' : Split.money(Math.abs(net))) + '</span></div>';
      }).join('') + '</div>') +
      '<div class="caption" style="text-align:center;margin:4px 0">Total spent: <b class="num">' + Split.money(r.total) + '</b></div>' +
      '<button class="btn btn-primary btn-block" type="button" data-act="copy-summary">Copy summary for the group chat</button>';
    }

    var back = isLedgerRoom() ? '#/' : '#/r/' + esc(S.code) + (room.meet ? '/spots' : '');
    // Summary first: total, then your own balance (from split.js), then everyone's balance.
    var myNet = S.me && people.some(function (p) { return p.id === S.me; }) ? (r.balances[S.me] || 0) : null;
    var you = Split.youLine(myNet);
    var summary = '<section class="ledger-sum" aria-label="Ledger summary">' +
      '<div class="ls-kicker">' + esc(room.name) + ' · ' + people.length + ' people</div>' +
      '<div class="ls-total num">' + Split.money(r.total) + '</div>' +
      (you ? '<div class="ls-pill ' + you.tone + '">' + esc(you.text) + '</div>'
           : '<div class="ls-hint">Pick who you are to see your balance</div>') +
      '</section>';
    var strip = people.length ? '<div class="bal-strip" aria-label="Balances">' + people.map(function (p, i) {
      var net = r.balances[p.id] || 0, cls = net > 0 ? 'in' : net < 0 ? 'out' : 'even';
      var first = p.id === S.me ? 'You' : ((p.name || '').trim().split(/\s+/)[0] || 'Someone');
      return '<button type="button" class="bal-chip" data-act="ledger-tab" data-t="settle">' + avatar(p, i, 'xl') +
        '<span class="bc-name">' + esc(first) + '</span>' +
        '<span class="bc-net num ' + cls + '">' + Split.signedMoney(net) + '</span></button>';
    }).join('') + '</div>' : '';
    // Sticky actions: Add expense and Settle up. Settle up carries the number of payments still to make.
    var nPay = r.transfers.length;
    var bar = '<nav class="ledger-bar" aria-label="Ledger actions"><div class="lb-in">' +
      '<button class="lb-btn lb-add" type="button" data-act="add-expense">+ Add expense</button>' +
      '<button class="lb-btn lb-settle' + (nPay ? '' : ' is-quiet') + '" type="button" data-act="ledger-tab" data-t="settle">' +
      (nPay ? 'Settle up · ' + nPay : 'All settled') + '</button></div></nav>';
    show('<main class="screen ledger-v2">' + topbar('Trip ledger', back, share) +
      '<div class="content">' + summary + strip +
      (S.me ? '' : joinAsHTML()) +
      '<div class="seg-tabs" role="tablist" aria-label="Ledger sections">' + tabBtns + '</div>' +
      '<div id="ledgerBody" role="tabpanel" aria-labelledby="tab-' + tab + '">' + body + '</div>' +
      '</div>' + bar + '</main>');
    if (S.handoff === S.code) { S.handoff = null; matchHandoff(); }
  }

  function settlePanelHTML(r, people, done) {
    var rows = r.transfers.map(function (t) {
      var from = people.find(function (p) { return p.id === t.from; }) || { name: 'Someone' };
      var to = people.find(function (p) { return p.id === t.to; }) || { name: 'Someone' };
      var key = t.from + '>' + t.to, paid = !!(S.data.room.bill && S.data.room.bill.paid && S.data.room.bill.paid[key]);
      var venmo = Split.venmoLink(to.venmo, t.cents, S.data.room.name + ' (OurStop)');
      return '<div class="pay-row' + (paid ? ' is-paid' : '') + '">' + avatar(from, peopleList().indexOf(from), 'sm') +
        '<span class="txt"><b>' + esc(from.name) + '</b> → <b>' + esc(to.name) + '</b>' + (paid ? '<span class="paid-note">Paid ✓</span>' : '') + '</span>' +
        '<span class="amt num">' + Split.money(t.cents) + '</span>' +
        (venmo && !paid ? '<a class="btn btn-sm btn-venmo" target="_blank" rel="noopener" href="' + esc(venmo) + '">Venmo</a>' : '') +
        '<button class="paid-toggle' + (paid ? ' on' : '') + '" type="button" data-act="toggle-paid" data-key="' + esc(key) + '" aria-pressed="' + paid + '">' +
          (paid ? icon('check', 'xs') + 'Paid' : 'Mark paid') + '</button></div>';
    }).join('');
    return (done ? '<div class="all-settled" role="status">All settled 🎉</div>' : '') +
      '<section class="settle-panel' + (done ? ' settled' : '') + '" aria-labelledby="settleTitle">' +
      '<div class="head"><h2 id="settleTitle">Who pays whom</h2><span class="caption num">' +
        (done ? 'all paid' : r.transfers.length + ' payment' + (r.transfers.length === 1 ? '' : 's')) + '</span></div>' +
      (rows || '<div class="empty">Everyone\'s square. Nothing to settle.</div>') +
      '</section>';
  }

  function openExpenseDialog(id, preset) {   // preset (new expense only): {title, taxTip}
    var dlg = document.getElementById('expDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'expDlg';
      dlg.setAttribute('aria-labelledby', 'expTitle');
      document.body.appendChild(dlg);
      dlg.addEventListener('click', function (e) {
        var t = e.target.closest('[data-act]');
        if (!t) return;
        if (t.dataset.act === 'close-dialog') dlg.close();
        else if (t.dataset.act === 'delete-expense') deleteExpense(dlg.dataset.editing);
      });
      dlg.addEventListener('submit', function (e) { e.preventDefault(); saveExpenseFromDialog(dlg); });
      dlg.addEventListener('change', function (e) {
        if (e.target.name === 'taxTip') dlg.querySelector('[data-tip-row]').hidden = !e.target.checked;
        updateAmountHint(dlg);
      });
      dlg.addEventListener('input', function (e) {
        if (e.target.name === 'amount' || e.target.name === 'tipPct') updateAmountHint(dlg);
      });
    }
    var L = ledgerOf(S.data.room), e = id ? L.expenses.find(function (x) { return x.id === id; }) : null;
    var people = peopleList();
    dlg.dataset.editing = e ? e.id : '';
    var payer = e ? e.payerId : (S.me || (people[0] && people[0].id));
    // Manually added expenses start with tax + tip OFF (people type the receipt total);
    // the auto-filled "Dinner at <place>" keeps it ON because there the amount is the food subtotal.
    var taxOn = e ? !!e.taxTip : !!(preset && preset.taxTip);
    dlg.innerHTML = '<form method="dialog" class="dlg" id="expenseForm">' +
      '<h3 id="expTitle">' + (e ? 'Edit expense' : 'Add expense') + '</h3>' +
      '<label class="field"><span class="caption">What was it?</span>' +
        '<input class="input" name="title" maxlength="60" placeholder="Dinner at Jongro BBQ" required value="' + esc(e ? e.title : (preset && preset.title) || '') + '"></label>' +
      '<label class="field"><span class="caption" data-amount-label>' + (taxOn ? 'Subtotal (before tax &amp; tip)' : 'Total paid') + '</span>' +
        '<div class="money"><span>$</span><input class="input num" name="amount" inputmode="decimal" placeholder="0.00" required value="' + (e ? (e.cents / 100).toFixed(2) : '') + '"></div></label>' +
      '<div class="caption amount-total" data-amount-total aria-live="polite"></div>' +
      '<label class="field"><span class="caption">Paid by</span>' +
        '<select class="input" name="payer">' + people.map(function (p) {
          return '<option value="' + esc(p.id) + '"' + (p.id === payer ? ' selected' : '') + '>' + esc(p.name) + '</option>';
        }).join('') + '</select></label>' +
      '<div class="field"><span class="caption">Split among</span><div class="check-list">' + people.map(function (p) {
        var on = e ? (e.among || []).indexOf(p.id) >= 0 : true;
        return '<label class="check-row"><input type="checkbox" name="among" value="' + esc(p.id) + '"' + (on ? ' checked' : '') + '>' + esc(p.name) + '</label>';
      }).join('') + '</div></div>' +
      '<label class="check-row"><input type="checkbox" name="taxTip"' + (taxOn ? ' checked' : '') + '>Add NYC tax + tip</label>' +
      '<div class="tip-row" data-tip-row' + (taxOn ? '' : ' hidden') + '>' +
        '<span class="caption">Tax ' + Split.NYC_TAX + '% · tip</span>' +
        '<input class="input num" name="tipPct" inputmode="decimal" value="' + (e && e.tipPct != null ? e.tipPct : 20) + '" aria-label="Tip percent">' +
        '<span class="caption">%</span></div>' +
      '<div class="dlg-actions">' +
        (e ? '<button class="btn btn-danger" type="button" data-act="delete-expense">Delete</button>' : '') +
        '<span class="grow"></span>' +
        '<button class="btn" type="button" data-act="close-dialog">Cancel</button>' +
        '<button class="btn btn-primary" type="submit">Save</button></div>' +
      '</form>';
    updateAmountHint(dlg);
    dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
    setTimeout(function () { var t = dlg.querySelector(preset && preset.title ? '[name=amount]' : '[name=title]'); if (t) t.focus(); }, 30);
  }

  // Field label + live total so nobody types a receipt total into a "subtotal" box.
  function updateAmountHint(dlg) {
    var f = dlg.querySelector('#expenseForm');
    if (!f) return;
    var on = f.taxTip.checked, lab = dlg.querySelector('[data-amount-label]'), out = dlg.querySelector('[data-amount-total]');
    if (lab) lab.textContent = on ? 'Subtotal (before tax & tip)' : 'Total paid';
    var cents = Split.parseMoney(f.amount.value);
    if (!on || !(cents > 0)) { out.textContent = on ? 'Enter the food and drink subtotal; we add tax and tip.' : ''; return; }
    var tip = Split.parseTipPct(f.tipPct.value);
    if (tip == null) { out.textContent = ''; return; }
    out.textContent = 'Total with tax ' + Split.NYC_TAX + '% + tip ' + tip + '%: ' + Split.money(Split.expenseTotal({ cents: cents, taxTip: true, tipPct: tip }));
  }

  function saveExpenseFromDialog(dlg) {
    var f = dlg.querySelector('#expenseForm');
    var title = f.title.value.trim(), cents = Split.parseMoney(f.amount.value);
    var among = Array.prototype.filter.call(f.querySelectorAll('[name=among]'), function (c) { return c.checked; })
      .map(function (c) { return c.value; });
    if (!title || !(cents > 0) || !among.length) {
      toast(!among.length ? 'Pick who shares this expense.' : !title ? 'Add a title and an amount.' : 'Enter an amount like 12.50.');
      return;
    }
    var tipPct = f.taxTip.checked ? Split.parseTipPct(f.tipPct.value) : 20;
    if (tipPct == null) { toast('Tip must be 0–100%'); f.tipPct.focus(); return; }
    var e = {
      id: dlg.dataset.editing || uuid(), title: title.slice(0, 60), cents: cents, payerId: f.payer.value, among: among,
      taxTip: f.taxTip.checked, tipPct: tipPct,
    };
    var editing = dlg.dataset.editing;
    dlg.close();
    saveExpenseOp(editing ? 'update' : 'add', e.id, e);
  }

  function deleteExpense(id) {
    var dlg = document.getElementById('expDlg');
    if (dlg) dlg.close();
    if (!id || !confirm('Delete this expense?')) return;
    saveExpenseOp('remove', id, null);
  }

  // Expense add / edit / delete go through the atomic RPCs (ledger_add, ledger_update, ledger_remove):
  // the server changes only this expense, so two people saving at once cannot lose each other's.
  // The screen updates at once (optimistic) and is then reloaded; the change broadcast reloads the others.
  // Queued behind saveLedger so the two never interleave.
  function saveExpenseOp(kind, id, expense) {
    var code = S.code, room = S.data.room, L = ledgerOf(room);
    var list = L.expenses.slice(), i = list.findIndex(function (x) { return x.id === id; });
    if (kind === 'remove') { if (i >= 0) list.splice(i, 1); }
    else if (i >= 0) list[i] = expense;
    else list.push(expense);
    room.bill = Object.assign({}, room.bill || {}, { kind: 'ledger', origin: billOrigin(room) || 'meetup', expenses: list, paid: L.paid });
    render();
    ledgerQueue = ledgerQueue.then(async function () {
      var st = storeFor(code);
      if (kind === 'add') await st.ledgerAdd(code, expense);
      else if (kind === 'update') await st.ledgerUpdate(code, id, expense);
      else await st.ledgerRemove(code, id);
      if (S.code === code) refresh();
    }).catch(function (err) { fail(err); if (S.code === code) refresh(); });
  }

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function copySummary() {
    var set = ledgerSettle(), r = set.r, people = peopleList(), L = set.L;
    var name = function (id) { return nameOf(id); };
    var lines = [S.data.room.name + ' — ' + Split.money(r.total) + ' total'];
    r.transfers.forEach(function (t) {
      var key = t.from + '>' + t.to, mark = L.paid[key] ? ' (paid)' : '';
      lines.push(name(t.from) + ' → ' + name(t.to) + ': ' + Split.money(t.cents) + mark);
    });
    if (!r.transfers.length) lines.push('All square.');
    var link = cloudLink(S.code);
    if (link) lines.push(link);
    lines.push(ATTRIBUTION);
    var text = lines.join('\n');
    navigator.clipboard.writeText(text).then(function () { toast('Summary copied'); })
      .catch(function () { prompt('Copy this:', text); });
  }



  // ------------------------------------------------------------ invite
  function isLedgerRoom() { return !!S.data && billOrigin(S.data.room) === 'ledger'; }
  // Meetup invites use the path form (/r/CODE) so chat apps show the room's preview.
  // The app lives at the site root. Ledger rooms keep their hash route.
  function inviteUrl() { return isLedgerRoom() ? roomUrl(S.code) + '/ledger' : location.origin + '/r/' + S.code; }
  function inviteText() {
    return isLedgerRoom()
      ? 'Join "' + S.data.room.name + '" on OurStop — add what you paid and we\'ll work out who owes whom.'
      : 'Where should we meet? Add your starting point on OurStop — 20 seconds, no sign-up.';
  }
  async function copyInvite(btn) {
    var url = inviteUrl();
    try {
      await navigator.clipboard.writeText(inviteText() + ' ' + url);
      btn.innerHTML = icon('check', 'sm') + 'Copied';
      setTimeout(function () { if (btn.isConnected) btn.innerHTML = icon('share', 'sm') + 'Copy invite link'; }, 2500);
    } catch (e) { prompt('Copy this invite link:', url); }
  }
  // Share sheet where the device has one; otherwise copy the link and say so.
  // text: what goes before the link (default: the invite sentence), e.g. "Nudge Dee:".
  async function shareInvite(text) {
    var url = inviteUrl();
    text = text || inviteText();
    if (navigator.share) {
      try { await navigator.share({ title: S.data.room.name + ' · OurStop', text: text, url: url }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text + ' ' + url); toast('Invite link copied — paste it in the group chat.'); }
    catch (e) { prompt('Copy this invite link:', url); }
  }

  // ------------------------------------------------------------ spinner (local only, no store)
  var WHEEL_TINTS = ['#F4DED3', '#E5EEE7', '#DCE7EC', '#EADFC5', '#F2DDE4'];
  var WHEEL_INKS = ['#C05B3C', '#20584D', '#3E6E8E', '#8F6418', '#A8506E'];
  var SPIN_KEY = 'pintu_spin_people', DECIDE_KEY = 'pintu_spin_decision';

  function spinState() {
    if (!S.spin) {
      var people = [];
      try { people = JSON.parse(lsGet(SPIN_KEY) || 'null') || []; } catch (e) { people = []; }
      S.spin = { people: Array.isArray(people) ? people : [], decision: lsGet(DECIDE_KEY) || 'Who covers dinner tonight',
        angle: 0, busy: false, winner: null, adding: false, seeded: !!people.length };
      if (!S.spin.people.length) seedSpinPeople();
    }
    return S.spin;
  }
  // First visit with nothing saved: start from the people in the most recent trip.
  function seedSpinPeople() {
    var last = loadTrips()[0];
    if (!last) return;
    storeFor(last.code).load(last.code).then(function (d) {
      if (!d || S.spin.seeded || S.spin.people.length) return;
      S.spin.people = d.people.map(function (p) { return p.name; });
      S.spin.seeded = true;
      saveSpinPeople();
      if (S.route === 'spin' && !S.spin.busy) renderSpin();
    }).catch(function () {});
  }
  function saveSpinPeople() { lsSet(SPIN_KEY, JSON.stringify(S.spin.people)); }

  // Wheel slices are narrow: cut names past 12 characters with an ellipsis (full name in a tooltip).
  function wheelLabel(name) { var a = Array.from(String(name)); return a.length > 12 ? a.slice(0, 11).join('').trim() + '…' : String(name); }
  function wheelSVG(names) {
    var n = names.length, R = 142, C = 150, html = '';
    if (n === 1) {
      html = '<circle cx="150" cy="150" r="' + R + '" fill="' + WHEEL_TINTS[0] + '"/>';
    } else {
      var A = 360 / n;
      for (var i = 0; i < n; i++) {
        var a0 = i * A * Math.PI / 180, a1 = (i + 1) * A * Math.PI / 180;
        var x0 = C + R * Math.sin(a0), y0 = C - R * Math.cos(a0), x1 = C + R * Math.sin(a1), y1 = C - R * Math.cos(a1);
        html += '<path d="M150 150 L' + x0.toFixed(2) + ' ' + y0.toFixed(2) + ' A' + R + ' ' + R + ' 0 ' + (A > 180 ? 1 : 0) + ' 1 ' +
          x1.toFixed(2) + ' ' + y1.toFixed(2) + ' Z" fill="' + WHEEL_TINTS[i % WHEEL_TINTS.length] + '" stroke="#FFFDF6" stroke-width="3"/>';
      }
      for (var j = 0; j < n; j++) {
        var mid = (j + 0.5) * A * Math.PI / 180, rr = R * 0.66;
        var size = n > 5 ? 13 : n > 3 ? 15 : 17, label = wheelLabel(names[j]);
        if (label.length > 9) size -= 2;   // long names: a step smaller, and cut at 12 characters
        html += '<text x="' + (C + rr * Math.sin(mid)).toFixed(1) + '" y="' + (C - rr * Math.cos(mid) + 6).toFixed(1) +
          '" text-anchor="middle" font-size="' + size + '" font-weight="700" fill="' + WHEEL_INKS[j % WHEEL_INKS.length] + '">' +
          (label !== names[j] ? '<title>' + esc(names[j]) + '</title>' : '') + esc(label) + '</text>';
      }
    }
    html += '<circle cx="150" cy="150" r="' + (R + 4) + '" fill="none" stroke="#DED8C6" stroke-width="2"/>';
    return '<svg viewBox="0 0 300 300" role="img" aria-label="Wheel with ' + esc(names.join(', ')) + '">' + html + '</svg>';
  }

  function renderSpin() {
    var st = spinState(), names = st.people;
    var winnerHTML = st.winner && !st.busy
      ? '<div class="winner" role="status"><span class="avatar sm ' + SLOT[Math.max(0, names.indexOf(st.winner)) % SLOT.length] + '">' + initial(st.winner) + '</span>' +
        '<span class="txt">' + decisionSentence(st.winner, st.decision) + '</span>' +
        '<a href="#/ledger">Log it</a></div>'
      : '';
    var chips = names.map(function (n, i) {
      return '<span class="person-chip">' + esc(n) + '<button type="button" data-act="spin-remove" data-i="' + i + '" aria-label="Remove ' + esc(n) + '"' + (st.busy ? ' disabled' : '') + '>×</button></span>';
    }).join('');
    chips += st.adding
      ? '<form class="add-chip-form" id="spinAddForm"><label style="display:block"><span class="sr">Name</span>' +
        '<input class="input" name="name" maxlength="30" placeholder="Name" autocomplete="off" required></label>' +
        '<button class="btn btn-sm btn-primary" type="submit"' + (st.busy ? ' disabled' : '') + '>Add</button></form>'
      : '<button class="add-chip" type="button" data-act="spin-add"' + (st.busy ? ' disabled' : '') + '>+ Add</button>';
    show('<main class="screen">' + topbar('Who pays · Spinner', '#/') +
      '<div class="content">' +
      '<label class="decide"><b>Decide:</b><span class="sr">What are we deciding</span>' +
        '<input name="decide" maxlength="80" value="' + esc(st.decision) + '" autocomplete="off"></label>' +
      '<div class="wheel-wrap">' +
        '<span class="wheel-pointer" aria-hidden="true"><svg viewBox="0 0 20 22"><path d="M10 22L1 4a2 2 0 0 1 2-3h14a2 2 0 0 1 2 3z" fill="currentColor"/></svg></span>' +
        '<div class="wheel" id="wheel" style="transform:rotate(' + st.angle + 'deg)">' + (names.length ? wheelSVG(names) : '') + '</div>' +
        '<button class="spin-btn" type="button" data-act="spin" ' + (names.length < 2 || st.busy ? 'disabled' : '') + '>Spin</button>' +
      '</div>' +
      (names.length < 2 ? '<p class="caption" style="text-align:center">Add at least two people to spin.</p>' : '') +
      winnerHTML +
      '<section class="panel people-card" aria-labelledby="spinPeople">' +
        '<div class="head"><h2 class="heading-sm" id="spinPeople">People</h2><span class="caption num">' + names.length + ' on the wheel</span></div>' +
        '<div class="people-chips">' + chips + '</div>' +
      '</section>' +
      '</div></main>');
  }
  function decisionSentence(name, decision) {
    var rest = (decision || '').replace(/^who\s+/i, '');
    return rest !== (decision || '') ? '<b>' + esc(name) + '</b> ' + esc(rest) : '<b>' + esc(name) + '</b> — ' + esc(decision || '');
  }

  function spin() {
    var st = S.spin;
    if (!st || st.busy || st.people.length < 2) return;
    var n = st.people.length, w = Math.floor(Math.random() * n);
    var slice = 360 / n, centre = (w + 0.5) * slice;
    var current = ((st.angle % 360) + 360) % 360;
    // Turn the wheel so the winner's slice centre lands under the pointer (top), after several full turns.
    var extra = ((360 - centre - current) % 360 + 360) % 360;
    st.angle = st.angle + 360 * 5 + extra;
    var winner = st.people[w];   // by name: the list can't change mid-spin, but don't rely on the index
    st.busy = true; st.winner = null;
    var wheel = document.getElementById('wheel'), btn = $app.querySelector('.spin-btn');
    if (btn) btn.disabled = true;
    // People can't be added or removed while the wheel turns.
    $app.querySelectorAll('[data-act="spin-remove"], [data-act="spin-add"], #spinAddForm button').forEach(function (b) { b.disabled = true; });
    if (!wheel) return;
    var still = reducedMotion();
    if (!still) wheel.classList.add('spinning');
    wheel.style.transform = 'rotate(' + st.angle + 'deg)';
    setTimeout(function () {
      if (!S.spin) return;
      S.spin.busy = false; S.spin.winner = S.spin.people.indexOf(winner) >= 0 ? winner : null;
      if (S.route === 'spin') renderSpin();
    }, still ? 0 : 3050);
  }

  function openBackup() {
    var dlg = document.getElementById('backupDlg');
    if (!dlg) {
      dlg = document.createElement('dialog');
      dlg.id = 'backupDlg';
      dlg.setAttribute('aria-labelledby', 'backupTitle');
      document.body.appendChild(dlg);
      dlg.addEventListener('click', function (e) {
        var t = e.target.closest('[data-act]');
        if (!t) return;
        if (t.dataset.act === 'close-dialog') dlg.close();
        if (t.dataset.act === 'backup-download') downloadBackup();
        if (t.dataset.act === 'backup-restore') dlg.querySelector('input[type=file]').click();
      });
      dlg.addEventListener('change', function (e) {
        if (e.target.type === 'file' && e.target.files[0]) restoreFromFile(e.target.files[0], dlg);
      });
    }
    var count = loadTrips().length;
    dlg.innerHTML = '<div class="dlg">' +
      '<h3 id="backupTitle">Backup &amp; restore</h3>' +
      '<p class="backup-note">Your trips list lives on this phone. Download it as a file to keep a copy or move to another phone, then restore it there.</p>' +
      '<p class="backup-note small">Rooms are kept on the server when real-time sharing is on. In local demo mode they exist only in this browser.</p>' +
      '<p class="caption num">' + count + ' trip' + (count === 1 ? '' : 's') + ' saved on this phone.</p>' +
      '<button class="btn btn-primary btn-block" type="button" data-act="backup-download">Download backup</button>' +
      '<button class="btn btn-outline btn-block" type="button" data-act="backup-restore">Restore from file…</button>' +
      '<input type="file" accept="application/json,.json" hidden>' +
      '<div class="dlg-actions"><button class="btn" type="button" data-act="close-dialog">Done</button></div></div>';
    dlg.showModal ? dlg.showModal() : dlg.setAttribute('open', '');
  }

  function downloadBackup() {
    // Trips plus who you are in each room (pintu_me_<code>) and your name, so a restore keeps you "you".
    var trips = loadTrips(), me = {};
    trips.forEach(function (t) { var id = getMe(t.code); if (id) me[t.code] = id; });
    var body = JSON.stringify({ app: 'pintu-nyc', version: 2, saved: new Date().toISOString(), trips: trips,
      me: me, name: savedName() || undefined }, null, 2);
    var url = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url; a.download = 'pintu-trips-' + nyNow().date + '.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Backup downloaded');
  }

  function restoreFromFile(file, dlg) {
    var reader = new FileReader();
    reader.onload = function () {
      try {
        // Parsing and merging is pure (PintuStore.parseBackup, tested in tests/run.js); only the writes are here.
        var res = window.PintuStore.parseBackup(JSON.parse(reader.result), loadTrips(), function (code) { return !!getMe(code); });
        saveTrips(res.trips);
        // Identities: only rooms where this browser doesn't already know who you are (parseBackup skips the rest).
        var idsAdded = 0;
        Object.keys(res.me).forEach(function (code) { lsSet('pintu_me_' + code, res.me[code]); idsAdded++; });
        if (res.name && !savedName()) lsSet('pintu_name', res.name);
        var added = res.added;
        toast(added ? 'Restored ' + added + ' trip' + (added === 1 ? '' : 's')
          : idsAdded ? 'Restored who you are in ' + idsAdded + ' trip' + (idsAdded === 1 ? '' : 's') : 'Nothing new in that backup');
        if (dlg) dlg.close();
        if (S.route === 'trips') renderTrips();
      } catch (err) { toast('That file isn\'t an OurStop backup.'); }
    };
    reader.readAsText(file);
  }

  // ------------------------------------------------------------ actions
  var ACTIONS = {
    'trip-filter': function (t) { S.tripFilter = t.dataset.f; renderTrips(); },
    'meet-again': function (t) { meetAgain(t.dataset.code); },
    'rsvp': function (t) { setRsvp(t.dataset.rsvp); },
    'food-more': function () { S.foodMore = !S.foodMore; render(); },
    'when-now': function () { S.whenOpen = false; setWhen(null); },
    'when-pick': function () {
      S.whenOpen = !S.whenOpen; render();
      if (S.whenOpen) { var d = $('#whenDate'); if (d) d.focus(); }
    },
    'add-friend': function () { S.addingFriend = true; render(); },
    'claim-me': function (t) {
      var p = peopleList()[personIndex(t.dataset.id)];
      if (!p) return;
      lsSet('pintu_name', p.name);
      setMe(S.code, p.id); S.openPerson = p.id; render(); refresh();
      afterClaim(p);
    },
    'invitee-tour': function () { openVideoModal(); },
    'sheet-when': function () { S.sheetWhen = !S.sheetWhen; render(); },
    'toggle-person': function (t) {
      var id = t.dataset.id, p = peopleList()[personIndex(id)];
      S.openPerson = whereOpenId() === id ? '' : id;
      if (S.openPerson && p && !p.origin) S.focusOrigin = id;   // a row opened to add a starting point gets the cursor
      render();
    },
    'remove-person': async function (t) {
      var p = peopleList()[personIndex(t.dataset.id)];
      if (!p || !canRemove(p.id) || !confirm('Remove ' + p.name + ' from this meetup?')) return;
      try { await storeFor(S.code).removePerson(p.id); if (p.id === S.me) { S.me = null; lsSet('pintu_me_' + S.code, ''); } refresh(); }
      catch (err) { fail(err); }
    },
    'locate': function (t) { locateFor(t.dataset.id); },
    'pick-origin': function (t) {
      var hit = (S.originHits && S.originHits[t.dataset.pid] || [])[+t.dataset.i];
      if (!hit) return;
      var origin = hit.station ? { label: hit.label, station: hit.station } : { label: hit.label, lat: hit.lat, lon: hit.lon };
      hideOriginResults(t.dataset.pid);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // let the card redraw
      saveOrigin(t.dataset.pid, origin);
    },
    'meet': async function (t) {
      var st = subway.stations[+t.dataset.station], plan = currentPlan();
      if (plan && !confirm('Meet at ' + st.name + ' instead? That clears the plan for ' + plan.name + '.')) return;
      t.disabled = true;
      try {
        S.data.room.meet = { station: st.id, name: st.name, lat: st.lat, lon: st.lon, by: S.me };   // optimistic
        render();
        await storeFor(S.code).updateRoom(S.code, { meet: S.data.room.meet });
      } catch (err) { fail(err); refresh(); }
    },
    // Un-choose the stop (room.meet = null) so every card shows "Meet here" again.
    'change-stop': async function (t) {
      var plan = currentPlan();
      if (plan && !confirm('Change the stop? That also clears the plan for ' + plan.name + '.')) return;
      t.disabled = true;
      try {
        S.data.room.meet = null;   // optimistic
        render();
        await storeFor(S.code).updateRoom(S.code, { meet: null });
      } catch (err) { fail(err); refresh(); }
    },
    // Spots: re-sort the same stop cards (UI only, not stored in the room).
    'spot-sort': function (t) { S.spotSort = t.dataset.sort === 'total' ? 'total' : 'fair'; render(); },
    'food-filter': function (t) {
      var f = t.dataset.f, wasOpen = S.filtersOpen;
      if (f === 'open') S.foodOpen = !S.foodOpen;
      else if (f === 'reset') { S.foodFilter = 'all'; S.foodOpen = false; }
      else S.foodFilter = f;
      // Choosing a chip in the Filters sheet applies it and closes the sheet.
      S.filtersOpen = false; S.filterFocus = wasOpen ? 'button' : null;
      S.pickId = null; render();
    },
    'filters-open': function () { S.filtersOpen = true; S.filterFocus = 'sheet'; render(); },
    'filters-close': function () { closeFilters(); },
    'retry': function () { S.venueError = ''; render(); },
    'wider': function () { S.venueRadius = 1000; render(); },
    'dice': function () {
      var list = S.venues[spotKey()] || [], mine = {};
      (S.data.votes || []).forEach(function (v) { if (v.person_id === S.me) mine[v.venue_id] = true; });
      var t = hangoutTime(), f = S.foodFilter || 'all';
      var pool = list.filter(function (v) { return !mine[v.id] && matchesFood(v, f, t); });
      if (!pool.length) return toast('No places left to pick from.');
      S.pickId = pool[Math.floor(Math.random() * pool.length)].id;
      render();
    },
    'vote': function (t) { castVote(t.dataset.v, +t.dataset.vote); },
    'match-dismiss': function () { dismissMatch(); },
    'match-dismiss-bg': function (t, e) { if (e.target === t) dismissMatch(); },
    'match-split': function () { S.celebrate = null; S.handoff = S.code; },   // the ledger picks this up (matchHandoff)
    'lock-plan': function (t) { openLock(t.dataset.v); },
    'lock-close': function () { closeLock(); },
    'lock-day': function (t) { setLockDay(S.lock, +t.dataset.day); S.lockFocus = '.lock-sheet [data-act="lock-day"][data-day="' + t.dataset.day + '"]'; render(); },
    'lock-pick-date': function () {
      var L = S.lock;
      L.date = L.date || Plan.addDays(lockToday().date, 7);
      setLockDay(L, 'date');
      S.lockFocus = '.lock-sheet [data-lock-date]';
      render();
    },
    'lock-time': function (t) { S.lock.time = t.dataset.time; S.lock.timeMode = 'chip'; S.lockFocus = '.lock-sheet [data-act="lock-time"][data-time="' + t.dataset.time + '"]'; render(); },
    'lock-time-other': function () { S.lock.timeMode = 'other'; S.lockFocus = '.lock-sheet [data-lock-time]'; render(); },
    'lock-confirm': function () { lockConfirm(); },
    'add-calendar': function () { downloadIcs(); },
    'unlock-plan': function () { unlockPlan(); },
    'add-origin': function () { S.focusOrigin = S.me; S.openPerson = S.me; },   // the link opens the room screen; renderWhere scrolls to my card
    'share-plan': function () { sharePlan(); },
    'plan-peek': function () { S.planPeek = true; render(); },   // the deck, without unlocking the plan
    'plan-back': function () { S.planPeek = false; render(); },
    'undo': function () { undoVote(); },
    'nudge': function (t) {
      var p = peopleList()[personIndex(t.dataset.id)];
      if (p) shareInvite('Hey ' + p.name + ', your turn to swipe — open this:');
    },
    'copy-link': function (t) { copyInvite(t); },
    'copy-organizer': function (t) { copyOrganizerLink(t); },
    'delete-room': function () { deleteRoomNow(); },
    'share': function () { shareInvite(); },
    'invite': function () { shareInvite(); },
    'ledger-tab': function (t) { S.ledgerTab = t.dataset.t; render(); },
    'add-expense': function () {
      if (peopleList().length < 2) { toast('Add at least one more person first'); S.ledgerTab = 'people'; render(); return; }
      openExpenseDialog(null);
    },
    'edit-expense': function (t) { openExpenseDialog(t.dataset.id); },
    'ledger-remove': async function (t) {
      var p = peopleList()[personIndex(t.dataset.id)];
      if (!p || !canRemove(p.id, true)) return;
      // Removing someone who is on an expense would change everyone's balances,
      // so they have to be taken off those expenses first.
      var L = ledgerOf(S.data.room);
      var paidFor = L.expenses.find(function (e) { return e.payerId === p.id; });
      var inOn = L.expenses.find(function (e) { return (e.among || []).indexOf(p.id) >= 0; });
      if (paidFor) return toast(p.name + ' paid for ' + paidFor.title + ' — reassign or delete that expense first.');
      if (inOn) return toast(p.name + ' is splitting ' + inOn.title + ' — take them off that expense first.');
      if (!confirm('Remove ' + p.name + ' from this trip?')) return;
      try {
        await storeFor(S.code).removePerson(p.id);
        if (p.id === S.me) { S.me = null; lsSet('pintu_me_' + S.code, ''); }
        refresh();
      } catch (err) { fail(err); }
    },
    'toggle-paid': function (t) {
      var L = ledgerOf(S.data.room), paid = Object.assign({}, L.paid);
      var marking = !paid[t.dataset.key];
      if (marking) paid[t.dataset.key] = true; else delete paid[t.dataset.key];
      var r = ledgerSettle().r;
      var done = marking && r.transfers.length && r.transfers.every(function (x) { return paid[x.from + '>' + x.to]; });
      saveLedger({ expenses: L.expenses, paid: paid });
      if (done) toast('All settled 🎉');
    },
    'copy-summary': function () { copySummary(); },
    'backup': function () { openBackup(); },
    'spin': function () { spin(); },
    'spin-add': function () { if (S.spin.busy) return; S.spin.adding = true; renderSpin(); },
    'spin-remove': function (t) {
      if (S.spin.busy) return;
      S.spin.people.splice(+t.dataset.i, 1); saveSpinPeople(); renderSpin();
    },
  };
  document.addEventListener('keydown', function (e) {
    var SHEET = '.filter-sheet, .lock-sheet';   // the bottom sheets that trap focus
    if (e.key === 'Escape' && S.lock && $app.querySelector('.lock-sheet')) { e.preventDefault(); closeLock(); }
    else if (e.key === 'Escape' && $app.querySelector('.match-overlay')) dismissMatch();
    else if (e.key === 'Escape' && S.filtersOpen && $app.querySelector('.filter-sheet')) { e.preventDefault(); closeFilters(); }
    if (e.key === 'Tab' && $app.querySelector(SHEET)) {   // keep Tab inside the open sheet
      var fs = Array.prototype.slice.call($app.querySelectorAll(SHEET.split(', ').map(function (s) { return s + ' button:not([disabled])'; }).join(', ')));
      if (fs.length) {
        var fa = document.activeElement, fF = fs[0], fL = fs[fs.length - 1], sheetEl = $app.querySelector(SHEET);
        if (e.shiftKey && (fa === fF || !sheetEl.contains(fa))) { e.preventDefault(); fL.focus(); }
        else if (!e.shiftKey && (fa === fL || !sheetEl.contains(fa))) { e.preventDefault(); fF.focus(); }
      }
    }
    if (e.key === 'Tab') {   // keep Tab inside the match dialog while it is open
      var card = $app.querySelector('.match-card');
      if (card) {
        var f = Array.prototype.slice.call(card.querySelectorAll('a[href], button:not([disabled])'));
        if (f.length) {
          var first = f[0], last = f[f.length - 1], a = document.activeElement;
          if (e.shiftKey && (a === first || a === card || !card.contains(a))) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && (a === last || !card.contains(a))) { e.preventDefault(); first.focus(); }
        }
      }
    }
    // Backspace or U takes back this device's last vote on the deck.
    if ((e.key === 'Backspace' || e.key === 'u' || e.key === 'U') && !e.altKey && !e.ctrlKey && !e.metaKey && S.route === 'food' && S.me) {
      var tg = e.target;
      if (tg && (/^(INPUT|TEXTAREA|SELECT)$/.test(tg.tagName) || tg.isContentEditable)) return;
      if (document.querySelector('dialog[open]') || $app.querySelector('.match-overlay') || $app.querySelector('.filter-sheet, .lock-sheet')) return;
      e.preventDefault();
      undoVote();
    }
  });
  $app.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t || !ACTIONS[t.dataset.act]) return;
    ACTIONS[t.dataset.act](t, e);
  });
  $app.addEventListener('change', function (e) {
    if (e.target.name === 'decide' && S.spin) {
      S.spin.decision = e.target.value.trim() || 'Who covers dinner tonight';
      lsSet(DECIDE_KEY, S.spin.decision);
      return;
    }
    if (e.target.hasAttribute('data-venmo')) {
      var pid = e.target.getAttribute('data-venmo'), handle = e.target.value.trim().replace(/^@/, '') || null;
      var pp = peopleList()[personIndex(pid)];
      if (pp) pp.venmo = handle;
      storeFor(S.code).updatePerson(pid, { venmo: handle }).catch(fail);
      if (e.target.closest('#venmoAskForm') && handle) { toast('Venmo saved — friends can pay you in one tap'); setTimeout(render, 0); }
      return;
    }
    if (e.target.hasAttribute('data-lock-date') || e.target.hasAttribute('data-lock-time')) {
      var L = S.lock, val = e.target.value;
      if (!L || !val) return;
      if (e.target.hasAttribute('data-lock-date')) { L.date = val; setLockDay(L, 'date'); S.lockFocus = '.lock-sheet [data-lock-date]'; }
      else { L.time = val; L.timeMode = 'other'; S.lockFocus = '.lock-sheet [data-lock-time]'; }
      render();
      return;
    }
    if (e.target.id !== 'whenDate' && e.target.id !== 'whenTime') return;
    var d = $('#whenDate').value, tm = $('#whenTime').value;
    // Leave the field first so the change redraws now (the pill shows the new time at once).
    if (d && tm) { e.target.blur(); setWhen({ date: d, time: tm }); }
  });
  $app.addEventListener('submit', function (e) {
    var f = e.target;
    e.preventDefault();
    // Typing defers redraws (isBusy); a submitted add-name form is done typing.
    if (/^(addFriendForm|ledgerPersonForm|joinAsForm|spinAddForm|venmoAskForm)$/.test(f.id) && document.activeElement) document.activeElement.blur();
    if (f.id === 'venmoAskForm') return;   // the blur above fires the input's change, which saves it
    if (f.id === 'joinForm') return handleJoinHome(f);
    if (f.id === 'createForm') return createRoomFromForm(f);
    if (f.id === 'joinRoomForm') {
      var code = cleanCode(f.code.value);
      if (!/^[A-Z0-9]{6,10}$/.test(code)) { toast('Room codes are 6 to 10 letters and numbers.'); return; }
      var typed = $('#createForm input[name="me"]');
      if (typed && typed.value.trim()) lsSet('pintu_name', typed.value.trim());
      location.hash = '#/r/' + code;
      return;
    }
    if (f.id === 'joinAsForm') {
      var name = f.name.value.trim();
      if (!name) return;
      lsSet('pintu_name', name);
      storeFor(S.code).addPerson(S.code, { name: name }).then(function (row) {
        setMe(S.code, row.id); refresh();
      }).catch(fail);
      return;
    }
    if (f.id === 'ledgerNewForm') return createLedgerFromForm(f);
    if (f.id === 'spinAddForm') {
      var sn = f.name.value.trim();
      if (!sn || S.spin.busy) return;
      S.spin.people.push(sn.slice(0, 30)); S.spin.adding = false; saveSpinPeople(); renderSpin();
      return;
    }
    if (f.id === 'ledgerPersonForm') {
      var lname = f.name.value.trim();
      if (!lname) return;
      storeFor(S.code).addPerson(S.code, { name: lname }).then(function () { refresh(); }).catch(fail);
      return;
    }
    if (f.id === 'addFriendForm') {
      var fname = f.name.value.trim();
      if (!fname) return;
      storeFor(S.code).addPerson(S.code, { name: fname }).then(function () { refresh(); }).catch(fail);
      return;
    }
    if (f.hasAttribute('data-origin-form')) {
      var pid = f.getAttribute('data-origin-form'), q = f.q.value.trim();
      searchOriginInline(pid, q, true);
    }
  });

  // ------------------------------------------------------------ boot
  async function boot() {
    try {
      var res = await fetch('data/subway.json');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      subway = new window.PintuSubway.Subway(await res.json());
      subway.stations.forEach(function (st) { stationIdx[st.id] = st.idx; });
      try {
        var vres = await fetch('data/venues.json');
        if (vres.ok) subway.setPlaces(await vres.json());
      } catch (e) { console.warn('venues.json not loaded; ranking by time only', e); }
    } catch (err) {
      $app.innerHTML = '<div class="error" style="margin:40px 16px">Couldn\'t load the subway map (' + esc(err.message) + '). Refresh to try again.</div>';
      return;
    }
    window.addEventListener('hashchange', route);
    route();
  }

  boot();
})();
