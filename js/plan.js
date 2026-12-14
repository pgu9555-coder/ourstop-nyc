/* Pintu NYC — group decision helpers. Pure functions (no DOM, no store).
 *
 *   voters(votes, peopleIds)        ids of people with at least one vote, in people order
 *   matches(tally, voterIds)        places every voter liked (needs 2+ voters)
 *   progress(peopleIds, votes, ids) how far each person is through the deck
 *   planFrom(venue, by, meetAt)     the small {venueId, name, ..., lockedAt, at?} stored in room.meet.plan
 *   meetingAt(plan)                 the meeting ISO time, or null (plans locked before the time picker have none)
 *   meetWhen(plan, nowMs)           {lead, time, head, eyebrow} for a timed plan, else null
 *   icsFor(plan, opts)              RFC 5545 calendar file text (CRLF), or null without a time
 *   shareText(plan, when, stop, url, rsvpText)
 *   rsvpSummary(people)           {k, n, answered, text}: "3 of 4 in" once anyone answered
 *   rsvpToggle(current, tapped)   the RSVP to save when a button is tapped (tapping the same one clears it)
 *   seedSeen(stored, matchIds, planId) first-open seed for the "matches already celebrated" list
 *   nyParts / addDays / dayDiff / weekday / meetingIso / timeChips / clockText / dayLabel
 *                                   New York wall-clock helpers for the lock sheet
 */
(function (root) {
  'use strict';

  function voters(votes, peopleIds) {
    var has = {};
    (votes || []).forEach(function (v) { has[v.person_id] = true; });
    return (peopleIds || []).filter(function (id) { return has[id]; });
  }

  // A match is a place every person who has voted said yes to. People who
  // haven't swiped yet don't block it, so a late joiner can't undo a match
  // by just opening the link.
  function matches(tally, voterIds) {
    voterIds = voterIds || [];
    if (voterIds.length < 2) return [];
    return Object.keys(tally || {}).map(function (id) { return tally[id]; }).filter(function (t) {
      return voterIds.every(function (id) { return t.yes.indexOf(id) >= 0; });
    });
  }

  // {id: {n, N, state}} where state is 'done' (seen the whole deck), 'progress' or 'none'.
  // deckIds: the venue ids of the current deck; without it (still loading) N is 0
  // and only 'progress' / 'none' are reported.
  function progress(peopleIds, votes, deckIds) {
    var inDeck = null;
    if (deckIds) { inDeck = {}; deckIds.forEach(function (id) { inDeck[id] = true; }); }
    var count = {}, any = {};
    (votes || []).forEach(function (v) {
      any[v.person_id] = true;
      if (!inDeck || inDeck[v.venue_id]) count[v.person_id] = (count[v.person_id] || 0) + 1;
    });
    var N = deckIds ? deckIds.length : 0, out = {};
    (peopleIds || []).forEach(function (id) {
      var n = count[id] || 0;
      out[id] = { n: n, N: N, state: !any[id] ? 'none' : (N && n >= N ? 'done' : 'progress') };
    });
    return out;
  }

  function str(s, max) { return typeof s === 'string' && s.trim() ? s.trim().slice(0, max || 200) : undefined; }
  function num(x) { return typeof x === 'number' && isFinite(x) ? x : undefined; }
  function isoOrUndefined(s) {
    if (typeof s !== 'string' || !s) return undefined;
    return isFinite(Date.parse(s)) ? s : undefined;
  }

  // Only what the plan card needs; undefined fields drop out of the JSON.
  // meetAt: the ISO time the group chose (optional). lockedAt: when it was locked.
  // Plans saved before the time picker put the lock time in `at` and had no lockedAt,
  // so meetingAt() ignores them.
  function planFrom(v, by, meetAt) {
    v = v || {};
    var p = {
      venueId: String(v.id), name: str(v.name, 120) || 'This place', address: str(v.address, 160),
      lat: num(v.lat), lon: num(v.lon), website: str(v.website, 500), book: str(v.book, 500),
      cuisine: str(v.cuisine, 60), lockedBy: by || null, lockedAt: new Date().toISOString(),
      at: isoOrUndefined(meetAt),
    };
    Object.keys(p).forEach(function (k) { if (p[k] === undefined) delete p[k]; });
    return p;
  }

  // ------------------------------------------------------------ meeting time
  // The app is NYC-only and room times are New York wall-clock, so the lock sheet's
  // day and time are New York wall-clock too, whatever the phone's time zone is.
  var NY_FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  // {date: 'YYYY-MM-DD', time: 'HH:MM', min: minutes after midnight, dow: 0=Sun} in New York.
  function nyParts(ms) {
    var p = {};
    NY_FMT.formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    var date = p.year + '-' + p.month + '-' + p.day;
    return { date: date, time: p.hour + ':' + p.minute, min: (+p.hour) * 60 + (+p.minute),
      dow: new Date(date + 'T00:00:00Z').getUTCDay() };
  }
  // New York's offset from UTC at an instant, in minutes (-300 in winter, -240 in summer).
  function nyOffsetMin(ms) {
    var m = Math.floor(ms / 60000) * 60000, p = nyParts(m);
    return (Date.parse(p.date + 'T' + p.time + ':00Z') - m) / 60000;
  }
  function addDays(ymd, n) {
    var d = new Date(ymd + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayDiff(from, to) { return Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86400000); }
  function weekday(ymd) { return DAYS[new Date(ymd + 'T00:00:00Z').getUTCDay()]; }

  // New York wall-clock ('2026-12-14', '19:00') -> '2026-12-14T19:00:00-05:00' (offset in force then).
  function meetingIso(date, time) {
    var wall = Date.parse(date + 'T' + time + ':00Z');
    if (!isFinite(wall)) return null;
    var off = nyOffsetMin(wall), inst = wall - off * 60000;
    off = nyOffsetMin(inst);   // the offset at the real instant (matters near a DST change)
    var a = Math.abs(off);
    return date + 'T' + time + ':00' + (off < 0 ? '-' : '+') + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
  }
  // Start times offered for one day, as 'HH:MM'. Today: 4 half-hour chips from the first
  // half hour at least 30 minutes away. Other days: 6:00 to 7:30 PM. nowMin: New York minutes after midnight.
  function timeChips(isToday, nowMin) {
    var out = [], start = isToday ? Math.ceil((nowMin + 30) / 30) * 30 : 18 * 60;
    for (var m = start; m < 24 * 60 && out.length < 4; m += 30) out.push(pad2(Math.floor(m / 60)) + ':' + pad2(m % 60));
    return out;
  }
  // 'HH:MM' or minutes -> '7:30 PM' style.
  function clockText(min) {
    if (typeof min === 'string') { var hm = min.split(':'); min = (+hm[0]) * 60 + (+hm[1]); }
    var h = Math.floor(min / 60), mi = min % 60;
    return ((h % 12) || 12) + ':' + pad2(mi) + ' ' + (h >= 12 ? 'PM' : 'AM');
  }
  // "Tonight", "Tomorrow" or "Tue, Dec 15" for a New York date, seen from today.
  function dayLabel(date, today) {
    var d = dayDiff(today, date);
    if (d === 0) return 'Tonight';
    if (d === 1) return 'Tomorrow';
    return weekday(date) + ', ' + MONTHS[+date.slice(5, 7) - 1] + ' ' + (+date.slice(8, 10));
  }
  // The meeting ISO time, only for plans that have one.
  function meetingAt(plan) {
    return plan && plan.lockedAt && plan.at && isFinite(Date.parse(plan.at)) ? plan.at : null;
  }
  // {lead: 'Tonight' | 'Today' | 'Tomorrow' | 'Tue, Dec 15', time: '7:30 PM', head: 'Tonight · 7:30 PM', eyebrow}
  function meetWhen(plan, nowMs) {
    var at = meetingAt(plan);
    if (!at) return null;
    var p = nyParts(Date.parse(at)), today = nyParts(nowMs == null ? Date.now() : nowMs).date;
    var d = dayDiff(today, p.date), evening = p.min >= 17 * 60;
    var lead = d === 0 ? (evening ? 'Tonight' : 'Today') : d === 1 ? 'Tomorrow' : dayLabel(p.date, today);
    var time = clockText(p.min);
    return { lead: lead, time: time, head: lead + ' · ' + time,
      eyebrow: d === 0 ? (evening ? 'Tonight\'s plan' : 'Today\'s plan') : 'Plan for ' + DAYS[p.dow] };
  }

  // when: {lead: 'Tonight' | 'Fri' | 'Now', time: '8 PM' | ''}. With timed: true the time
  // reads right after the lead: "Tonight 7:30 PM: Kazunori, 15 West 28 Street."
  function shareText(plan, when, stop, url, rsvpText) {
    var timed = !!(when && when.timed && when.time);
    var head = (when && when.lead ? when.lead : 'Tonight') + (timed ? ' ' + when.time : '');
    var s = head + ': ' + plan.name + (rsvpText ? ' (' + rsvpText + ')' : '') + (plan.address ? ', ' + plan.address : '') +
      (!timed && when && when.time ? ', ' + when.time : '') + '.';
    if (stop) s += ' Closest stop ' + stop + '.';
    if (url) s += ' Plan: ' + url;
    return s;
  }

  // "Are you in?" answers: people[].rsvp is 'in' | 'maybe' | 'out' | null (null or missing = no answer).
  // text is "3 of 4 in" once at least one person has answered, else null.
  function rsvpSummary(people) {
    var list = people || [], k = 0, answered = 0;
    list.forEach(function (p) {
      if (p && p.rsvp === 'in') k++;
      if (p && (p.rsvp === 'in' || p.rsvp === 'maybe' || p.rsvp === 'out')) answered++;
    });
    return { k: k, n: list.length, answered: answered, text: answered ? k + ' of ' + list.length + ' in' : null };
  }
  // Tapping the answer you already gave clears it; any other button sets it.
  function rsvpToggle(current, tapped) {
    if (tapped !== 'in' && tapped !== 'maybe' && tapped !== 'out') return null;
    return current === tapped ? null : tapped;
  }

  // RFC 5545 text escaping: backslash first, then ; , and newlines.
  function icsText(s) {
    return String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }
  // Folds one content line at 75 octets (UTF-8), never inside a character. A continuation
  // line starts with a space, which counts toward its 75.
  function fold(line) {
    var out = [], cur = '', bytes = 0;
    for (var ch of line) {
      var cp = ch.codePointAt(0), b = cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
      if (bytes + b > 75) { out.push(cur); cur = ' '; bytes = 1; }
      cur += ch; bytes += b;
    }
    out.push(cur);
    return out.join('\r\n');
  }
  // An .ics file for a timed plan: a two-hour event with a reminder an hour before.
  // opts: {code (room code, for the UID), stop (subway stop name), link (cloud room URL, or null for a demo room), now (ms)}
  function icsFor(plan, opts) {
    if (!plan || !plan.at) return null;
    var start = Date.parse(plan.at);
    if (!isFinite(start)) return null;
    opts = opts || {};
    var stamp = function (ms) { return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); };
    var code = String(opts.code || '').replace(/[^A-Za-z0-9]/g, '') || 'plan';
    var lines = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OurStop//Plan//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT',
      'UID:' + code + '-' + stamp(start) + '@ourstop',
      'DTSTAMP:' + stamp(opts.now != null ? opts.now : Date.now()),
      'DTSTART:' + stamp(start),
      'DTEND:' + stamp(start + 2 * 3600000),
      'SUMMARY:' + icsText(plan.name + ' · OurStop'),
    ];
    if (plan.address) lines.push('LOCATION:' + icsText(plan.address + ', New York, NY'));
    // Demo rooms pass no link (it would open nothing for anyone else): the description is just the stop.
    var desc = (opts.stop ? 'Meet near ' + opts.stop + '.' : '') + (opts.link ? (opts.stop ? ' ' : '') + 'Plan: ' + opts.link : '');
    if (desc) lines.push('DESCRIPTION:' + icsText(desc));
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(plan.name + ' in 1 hour'), 'TRIGGER:-PT1H',
      'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  // people: [{name, you}] who haven't swiped. "You haven't swiped yet" /
  // "Dee hasn't swiped yet" / "You and Dee haven't swiped yet" / ''.
  function notSwipedText(people) {
    people = people || [];
    if (!people.length) return '';
    var names = people.map(function (p) { return p.you ? 'You' : p.name; });
    // Someone literally named "You" reads as "You" too.
    var plural = names.length > 1 || names[0].toLowerCase() === 'you';
    var text = names.length === 1 ? names[0] : names.length === 2 ? names[0] + ' and ' + names[1]
      : names.slice(0, 2).join(', ') + ' and ' + (names.length - 2) + ' more';
    return text + (plural ? ' haven\'t' : ' hasn\'t') + ' swiped yet';
  }

  // "2 of 4 have swiped" / "1 of 3 has swiped"; '' when nobody has (or there is no one).
  function swipedCountText(voted, total) {
    if (!(voted > 0) || !(total > 0)) return '';
    return voted + ' of ' + total + (voted === 1 ? ' has' : ' have') + ' swiped';
  }

  // The per-device list of celebrated matches only exists since the overlay
  // shipped. stored: the raw localStorage value (null when the key is absent).
  // When there is no list yet, everything that is already a match (and the
  // locked plan's venue) counts as seen, so opening an old room never
  // re-celebrates; only matches that appear later do. Returns the list to
  // save, or null when a list already exists (leave it alone).
  function seedSeen(stored, matchIds, planId) {
    if (stored !== null && stored !== undefined) return null;
    var out = [];
    (matchIds || []).concat(planId ? [String(planId)] : []).forEach(function (id) {
      if (id != null && out.indexOf(id) < 0) out.push(id);
    });
    return out.slice(-50);
  }

  var api = {
    notSwipedText: notSwipedText, swipedCountText: swipedCountText, voters: voters, matches: matches, progress: progress,
    planFrom: planFrom, meetingAt: meetingAt, meetWhen: meetWhen, icsFor: icsFor, shareText: shareText, seedSeen: seedSeen,
    nyParts: nyParts, addDays: addDays, dayDiff: dayDiff, weekday: weekday, meetingIso: meetingIso,
    timeChips: timeChips, clockText: clockText, dayLabel: dayLabel,
    rsvpSummary: rsvpSummary, rsvpToggle: rsvpToggle,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PintuPlan = api;
})(typeof window !== 'undefined' ? window : this);
