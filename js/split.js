/* Pintu NYC — trip ledger splitting. Pure functions, all money in integer cents.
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
      '&note=' + encodeURIComponent(note || 'Pintu');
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

  var api = { NYC_TAX: NYC_TAX, allocate: allocate, expenseTotal: expenseTotal, settle: settle,
    originOf: originOf, mergeLedger: mergeLedger,
    money: money, parseMoney: parseMoney, parseTipPct: parseTipPct, venmoLink: venmoLink };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PintuSplit = api;
})(typeof window !== 'undefined' ? window : this);
