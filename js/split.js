/* OurStop — trip ledger splitting. Pure functions, all money in integer cents.
 * Tip is applied to the pre-tax subtotal (US custom).
 */
(function (root) {
  'use strict';

  var NYC_TAX = 8.875;

  // Split `total` cents across weights so the parts add up exactly.
  function allocate(total, weights) {
    var ids = Object.keys(weights).filter(function (k) { return weights[k] > 0; });
    var sum = ids.reduce(function (a, k) { return a + weights[k]; }, 0);
    var out = {};
    if (!ids.length || !sum) return out;
    var given = 0;
    var rows = ids.map(function (k) {
      var exact = total * weights[k] / sum, base = Math.floor(exact);
      given += base;
      return { k: k, base: base, frac: exact - base };
    });
    rows.sort(function (a, b) { return b.frac - a.frac || (a.k < b.k ? -1 : 1); });
    for (var i = 0; i < rows.length; i++) out[rows[i].k] = rows[i].base + (i < total - given ? 1 : 0);
    return out;
  }

  function money(cents) {
    return '$' + (cents / 100).toFixed(2);
  }

  /** "$1,234.5" -> 123450 cents, ".5" -> 50. Anything else (negative, 1e3, 1.234, ".", empty) -> null. */
  function parseMoney(text) {
    var s = String(text == null ? '' : text).replace(/[$,\s]/g, '');
    var m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(s) || /^()\.(\d{1,2})$/.exec(s);
    if (!m) return null;
    var cents = parseInt(m[1] || '0', 10) * 100 + parseInt(((m[2] || '') + '00').slice(0, 2), 10);
    return Number.isSafeInteger(cents) ? cents : null;
  }

  /** Tip field: "18", "18.5", "18%" -> number 0-100. Anything else (blank, -5, 101, junk) -> null. */
  function parseTipPct(text) {
    var s = String(text == null ? '' : text).replace(/[%\s]/g, '');
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return null;
    var n = parseFloat(s);
    return n >= 0 && n <= 100 ? n : null;
  }

  /** Venmo payment link that opens the app (or the web) prefilled. */
  function venmoLink(username, cents, note) {
    var user = String(username || '').replace(/^@/, '').trim();
    if (!user) return null;
    return 'https://venmo.com/' + encodeURIComponent(user) +
      '?txn=pay&amount=' + (cents / 100).toFixed(2) +
      '&note=' + encodeURIComponent(note || 'OurStop');
  }

  /**
   * Total for one ledger expense, in cents. `cents` is the amount entered
   * (the food subtotal); when `taxTip` is set, NYC tax and a tip percentage
   * on that subtotal are added on top.
   */
  function expenseTotal(e) {
    var sub = Math.max(0, Math.round(e.cents || 0));
    if (!e.taxTip) return sub;
    var tipPct = e.tipPct == null ? 20 : e.tipPct;
    return sub + Math.round(sub * NYC_TAX / 100) + Math.round(sub * tipPct / 100);
  }

  /**
   * Trip ledger settlement. expenses: [{id, cents, payerId, among:[ids], taxTip, tipPct}].
   * Each expense is split exactly across `among` (integer cents, via allocate()).
   * Ids not in `peopleIds` (someone removed) are ignored: an unknown payer drops the
   * expense from the balances, unknown sharers drop out of its split. Those expenses
   * are listed in `orphaned` (their ids) so the UI can ask someone to fix them.
   * Returns {total, balances:{id: cents}, transfers:[{from, to, cents}], orphaned:[ids]},
   * where balances are what each person is owed (+) or owes (-), summing to 0. Transfers
   * are greedy: the largest debtor pays the largest creditor, until everyone is square.
   */
  function settle(expenses, peopleIds) {
    var bal = {}, total = 0, known = {}, orphaned = [];
    (peopleIds || []).forEach(function (id) { bal[id] = 0; known[id] = true; });
    (expenses || []).forEach(function (e) {
      var listed = (e.among || []).filter(function (id) { return id; });
      if (!listed.length) return;              // nobody to split with: not a real expense
      var among = listed.filter(function (id) { return known[id]; });
      if (!known[e.payerId] || among.length < listed.length) orphaned.push(e.id);
      if (!known[e.payerId] || !among.length) return;
      var amt = expenseTotal(e), weights = {};
      total += amt;
      among.forEach(function (id) { weights[id] = 1; });
      var shares = allocate(amt, weights);
      bal[e.payerId] += amt;
      Object.keys(shares).forEach(function (id) { bal[id] -= shares[id]; });
    });
    var debtors = [], creditors = [];
    Object.keys(bal).forEach(function (id) {
      if (bal[id] < 0) debtors.push({ id: id, c: -bal[id] });
      else if (bal[id] > 0) creditors.push({ id: id, c: bal[id] });
    });
    var byAmount = function (a, b) { return b.c - a.c || (a.id < b.id ? -1 : 1); };
    debtors.sort(byAmount); creditors.sort(byAmount);
    var transfers = [], i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
      var m = Math.min(debtors[i].c, creditors[j].c);
      transfers.push({ from: debtors[i].id, to: creditors[j].id, cents: m });
      debtors[i].c -= m; creditors[j].c -= m;
      if (debtors[i].c === 0) i++;
      if (creditors[j].c === 0) j++;
    }
    return { total: total, balances: bal, transfers: transfers, orphaned: orphaned };
  }

  /**
   * Where a room's ledger came from: 'ledger' (made by the Trip ledger tool), 'meetup' (a meetup
   * room that started recording expenses), or null when the room has no ledger. Rooms from before
   * `origin` existed: a ledger with no meeting point is ledger-only.
   */
  function originOf(room) {
    var b = room && room.bill;
    if (!b || b.kind !== 'ledger') return null;
    if (b.origin === 'ledger' || b.origin === 'meetup') return b.origin;
    return room.meet ? 'meetup' : 'ledger';
  }

  /**
   * Three-way merge for a ledger save, so two people saving at once don't silently wipe each
   * other's changes. `base` is the ledger this browser last loaded, `local` is what it wants to
   * save (base plus this one change), `server` is the copy re-read just before writing (null if
   * the read failed). All are {expenses:[{id,...}], paid:{key:true}}.
   *  - An expense in base but not in local was deleted by this save: dropped everywhere.
   *  - An expense this save added or edited (differs from base): local version wins.
   *  - Anything else comes from the server, so others' new expenses, edits, deletions survive.
   *  - paid: the server's map, with only the keys this save toggled set to local's value.
   * Best-effort only: still read-then-write, so a save landing between the read and the write
   * can be lost, and edits to the same expense are last-writer-wins. The real fix is a
   * server-side merge RPC (lockdown branch).
   */
  function mergeLedger(base, local, server) {
    var key = function (list) {
      var m = {};
      (list || []).forEach(function (e) { if (e && e.id) m[e.id] = e; });
      return m;
    };
    base = base || {}; local = local || {};
    if (!server) return { expenses: (local.expenses || []).slice(), paid: Object.assign({}, local.paid) };
    var B = key(base.expenses), Lc = key(local.expenses), out = [], seen = {};
    var changed = function (id) { return !B[id] || JSON.stringify(B[id]) !== JSON.stringify(Lc[id]); };
    (server.expenses || []).forEach(function (e) {
      if (!e || !e.id || seen[e.id]) return;
      seen[e.id] = true;
      if (B[e.id] && !Lc[e.id]) return;                    // deleted by this save
      out.push(Lc[e.id] && changed(e.id) ? Lc[e.id] : e);
    });
    (local.expenses || []).forEach(function (e) {
      if (!e || !e.id || seen[e.id]) return;
      seen[e.id] = true;
      if (B[e.id] && !changed(e.id)) return;               // someone else deleted it; we didn't touch it
      out.push(e);
    });
    var paid = Object.assign({}, server.paid), bp = base.paid || {}, lp = local.paid || {};
    Object.keys(Object.assign({}, bp, lp)).forEach(function (k) {
      if (!!bp[k] === !!lp[k]) return;                     // not toggled by this save
      if (lp[k]) paid[k] = true; else delete paid[k];
    });
    return { expenses: out, paid: paid };
  }

  /** The venue a meetup room settled on: a locked plan if there is one, else the first
   *  place everyone liked (votes from people no longer in the room don't count). */
  function roomVenue(d) {
    var room = (d && d.room) || {}, plan = room.meet && room.meet.plan;
    if (plan) {
      var pv = plan.venue || plan;
      if (pv && pv.name) return { id: pv.id || plan.venueId || null, name: String(pv.name) };
    }
    var people = (d && d.people) || [], ids = {};
    people.forEach(function (p) { ids[p.id] = true; });
    if (people.length < 2) return null;
    var yes = {}, venue = {}, order = [];
    ((d && d.votes) || []).forEach(function (v) {
      if (!ids[v.person_id] || !(v.vote > 0)) return;
      if (!yes[v.venue_id]) { yes[v.venue_id] = {}; order.push(v.venue_id); }
      yes[v.venue_id][v.person_id] = true;
      venue[v.venue_id] = v.venue;
    });
    for (var i = 0; i < order.length; i++) {
      var id = order[i];
      if (Object.keys(yes[id]).length === people.length && venue[id] && venue[id].name) return { id: id, name: String(venue[id].name) };
    }
    return null;
  }

  /**
   * Snapshot of a loaded room for the My trips list (stored in localStorage, so keep it small).
   * d: {room, people, votes}; me: this browser's person id in the room (or null).
   * owe: what `me` still has to pay (-) or collect (+) over unpaid transfers, in cents.
   */
  function tripSummary(d, me) {
    var room = (d && d.room) || {}, people = (d && d.people) || [];
    var b = room.bill && room.bill.kind === 'ledger' ? room.bill : null;
    var ids = people.map(function (p) { return p.id; });
    var mine = ids.indexOf(me) >= 0;
    var expenses = b ? (b.expenses || []) : [], paid = (b && b.paid) || {};
    var r = settle(expenses, ids), owe = 0, unpaid = 0;
    r.transfers.forEach(function (t) {
      if (paid[t.from + '>' + t.to]) return;
      unpaid++;
      if (t.from === me) owe -= t.cents;
      if (t.to === me) owe += t.cents;
    });
    var ledgerOnly = !!b && (b.origin === 'ledger' || (b.origin !== 'meetup' && !room.meet));
    var v = ledgerOnly ? null : roomVenue(d);
    return {
      kind: ledgerOnly ? 'ledger' : 'meetup', nExp: expenses.length, total: r.total,
      mine: mine, owe: mine ? owe : 0, transfers: r.transfers.length, unpaid: unpaid,
      stop: room.meet && room.meet.name ? String(room.meet.name) : null, venue: v ? v.name : null,
    };
  }

  /** One short status for a trip card: {pill, tone, sub}. sum: tripSummary() output (or null for
   *  entries saved before summaries existed). pill is the badge text, sub the line under the name. */
  function tripStatus(sum, kind) {
    kind = (sum && sum.kind) || kind || 'meetup';
    var ledger = kind === 'ledger';
    if (!sum) return { pill: '', tone: 'grey', sub: ledger ? 'Trip ledger' : 'Meetup' };
    var money = null, tone = 'grey';
    if (sum.nExp) {
      if (sum.transfers && !sum.unpaid) { money = 'Settled 🎉'; tone = 'live'; }
      else if (sum.owe < 0) { money = 'You owe ' + money_(-sum.owe); tone = 'coral'; }
      else if (sum.owe > 0) { money = 'You\'re owed ' + money_(sum.owe); tone = 'pink'; }
      else if (!sum.transfers) money = 'Settled';
      else money = sum.mine ? 'You\'re square' : money_(sum.total) + ' total';
    }
    if (ledger) {
      return { pill: money || 'No expenses yet', tone: tone,
        sub: 'Trip ledger' + (sum.nExp ? ' · ' + money_(sum.total) : '') };
    }
    var stage = sum.venue ? 'Matched: ' + sum.venue : sum.stop ? 'Meeting at ' + sum.stop : 'Picking a spot';
    return money ? { pill: money, tone: tone, sub: stage } : { pill: stage, tone: sum.venue ? 'live' : sum.stop ? 'blue' : 'grey', sub: 'Meetup' };
  }
  var money_ = money;

  /** "Last: Kazunori · 28 St" for a trip card, from the last plan saved on it ({place, stop}), or null. */
  function lastPlanLabel(lp) {
    if (!lp || !lp.place) return null;
    return 'Last: ' + lp.place + (lp.stop ? ' \u00b7 ' + lp.stop : '');
  }

  /** Signed balance for a chip: '+$124.11' (owed), '\u2212$59.45' (owes), '$0.00' (square). */
  function signedMoney(cents) {
    if (!cents) return money(0);
    return (cents > 0 ? '+' : '\u2212') + money(Math.abs(cents));
  }

  /** "You" line for the ledger summary from your net (cents: + owed, - owe). null net = no person
   *  claimed on this device. tone: in | out | even, for the colours. */
  function youLine(net) {
    if (net == null) return null;
    if (net > 0) return { tone: 'in', text: 'You\'re owed ' + money(net) };
    if (net < 0) return { tone: 'out', text: 'You owe ' + money(-net) };
    return { tone: 'even', text: 'You\'re all square' };
  }

  var api = { NYC_TAX: NYC_TAX, allocate: allocate, expenseTotal: expenseTotal, settle: settle,
    originOf: originOf, mergeLedger: mergeLedger,
    money: money, signedMoney: signedMoney, youLine: youLine,
    parseMoney: parseMoney, parseTipPct: parseTipPct, venmoLink: venmoLink,
    roomVenue: roomVenue, tripSummary: tripSummary, tripStatus: tripStatus, lastPlanLabel: lastPlanLabel };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PintuSplit = api;
})(typeof window !== 'undefined' ? window : this);
