/* Pintu NYC — group decision helpers. Pure functions (no DOM, no store).
 *
 *   voters(votes, peopleIds)        ids of people with at least one vote, in people order
 *   matches(tally, voterIds)        places every voter liked (needs 2+ voters)
 *   progress(peopleIds, votes, ids) how far each person is through the deck
 *   planFrom(venue, by, at)         the small {venueId, name, ...} stored in room.meet.plan
 *   shareText(plan, when, stop, url)
 *   seedSeen(stored, matchIds, planId) first-open seed for the "matches already celebrated" list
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

  // Only what the plan card needs; undefined fields drop out of the JSON.
  function planFrom(v, by, at) {
    v = v || {};
    var p = {
      venueId: String(v.id), name: str(v.name, 120) || 'This place', address: str(v.address, 160),
      lat: num(v.lat), lon: num(v.lon), website: str(v.website, 500), book: str(v.book, 500),
      cuisine: str(v.cuisine, 60), lockedBy: by || null, at: at || new Date().toISOString(),
    };
    Object.keys(p).forEach(function (k) { if (p[k] === undefined) delete p[k]; });
    return p;
  }

  // when: {lead: 'Tonight' | 'Fri' | 'Now', time: '8 PM' | ''}
  function shareText(plan, when, stop, url) {
    var s = (when && when.lead ? when.lead : 'Tonight') + ': ' + plan.name +
      (plan.address ? ', ' + plan.address : '') + (when && when.time ? ', ' + when.time : '') + '.';
    if (stop) s += ' Closest stop ' + stop + '.';
    if (url) s += ' Plan: ' + url;
    return s;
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

  var api = { notSwipedText: notSwipedText, swipedCountText: swipedCountText, voters: voters, matches: matches, progress: progress, planFrom: planFrom, shareText: shareText, seedSeen: seedSeen };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PintuPlan = api;
})(typeof window !== 'undefined' ? window : this);
