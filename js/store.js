/* OurStop — data store.
 *
 * Cloud mode (Supabase, realtime across devices) when js/config.js has a
 * URL and anon key; otherwise local mode (localStorage, synced live across
 * tabs of the same browser) so the app always works for a demo.
 *
 * Shape of a loaded room:
 *   { room:   {code, name, meet, bill, created_at},
 *     people: [{id, room_code, name, origin, venmo, created_at}],
 *     votes:  [{room_code, person_id, venue_id, venue, vote}] }
 * room.meet is the chosen stop {station, name, lat, lon, by}, plus
 * meet.plan {venueId, name, address, ...} once someone locks in a place.
 */
(function (root) {
  'use strict';

  var ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  var CODE_LEN = 9;   // new rooms; the database and the client accept 6-10 (old rooms are 6)

  function newCode() {
    var bytes = new Uint8Array(CODE_LEN), s = '';
    (root.crypto || window.crypto).getRandomValues(bytes);
    for (var i = 0; i < CODE_LEN; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
    return s;
  }

  // Organizer token: 24 random bytes as base64url (32 characters). Only its sha256 reaches the
  // server (create_room hashes it). It is kept on this device under pintu_admin_<CODE> and only
  // ever appears in the organizer link fragment (#/r/CODE/settings?admin=TOKEN).
  var ADMIN_RE = /^[A-Za-z0-9_-]{16,64}$/;
  function newAdminToken() {
    var bytes = new Uint8Array(24), s = '';
    (root.crypto || window.crypto).getRandomValues(bytes);
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  /** Split "#/r/CODE/settings?admin=TOKEN" into {hash: "#/r/CODE/settings", admin: TOKEN|null}.
   *  The query is always dropped from the hash; admin is set only for a well-formed token. Pure. */
  function splitAdminHash(hash) {
    var h = String(hash || ''), i = h.indexOf('?');
    if (i < 0) return { hash: h, admin: null };
    var admin = null;
    h.slice(i + 1).split('&').forEach(function (kv) {
      var p = kv.split('=');
      if (p[0] === 'admin' && p.length === 2 && ADMIN_RE.test(p[1])) admin = p[1];
    });
    return { hash: h.slice(0, i), admin: admin };
  }

  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  // ---------------------------------------------------------------- cloud
  // The tables are not readable with the anon key (see
  // supabase/migration_002b_lockdown.sql; RPCs in migration_002a_rpcs.sql). Every read and write goes through a
  // SECURITY DEFINER function that needs the room code. Live sync: the
  // database broadcasts an empty "changed" signal on topic room:<code>; we
  // then reload with get_room.
  function CloudStore(url, key) {
    this.mode = 'cloud';
    this.db = root.supabase.createClient(url, key, { auth: { persistSession: false } });
    this._personRoom = {};   // person id -> room code, filled by load/addPerson
  }
  CloudStore.prototype._check = function (res) {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  };
  CloudStore.prototype._rpc = async function (fn, args) {
    return this._check(await this.db.rpc(fn, args));
  };
  // updatePerson/removePerson only get an id; the RPCs also need the code.
  CloudStore.prototype._codeOf = function (id) {
    var code = this._personRoom[id];
    if (!code) throw new Error('Person not found. Reload the room and try again.');
    return code;
  };
  CloudStore.prototype.createRoom = async function (name, admin) {
    for (var attempt = 0; attempt < 5; attempt++) {
      var code = newCode();
      var res = await this.db.rpc('create_room', { p_code: code, p_name: name, p_admin: admin });
      if (!res.error) return code;
      if (res.error.code !== '23505') throw new Error(res.error.message); // 23505 = taken
    }
    throw new Error('Could not create a room code, please try again.');
  };
  CloudStore.prototype.load = async function (code) {
    var d = await this._rpc('get_room', { p_code: code });
    if (!d || !d.room) return null;
    var map = this._personRoom;
    (d.people || []).forEach(function (p) { map[p.id] = code; });
    return { room: d.room, people: d.people || [], votes: d.votes || [] };
  };
  CloudStore.prototype.addPerson = async function (code, p) {
    var row = await this._rpc('add_person', {
      p_code: code, p_id: uuid(), p_name: p.name, p_origin: p.origin || null, p_venmo: p.venmo || null,
    });
    this._personRoom[row.id] = code;
    return row;
  };
  CloudStore.prototype.updatePerson = async function (id, patch) {
    await this._rpc('update_person', { p_code: this._codeOf(id), p_id: id, p_patch: patch });
  };
  CloudStore.prototype.removePerson = async function (id) {
    await this._rpc('remove_person', { p_code: this._codeOf(id), p_id: id });
    delete this._personRoom[id];
  };
  CloudStore.prototype.updateRoom = async function (code, patch) {
    await this._rpc('update_room', { p_code: code, p_patch: patch });
  };
  // Organizer delete: true when the room is gone, false when the token does not match
  // (or the room has no token). People, votes and the ledger cascade or go with the row.
  CloudStore.prototype.deleteRoom = async function (code, admin) {
    return !!(await this._rpc('delete_room', { p_code: code, p_admin: admin || '' }));
  };
  // Atomic expense writes (migration 004): the server locks the room row and changes only
  // bill.expenses, so two people adding at once cannot overwrite each other.
  CloudStore.prototype.ledgerAdd = async function (code, expense) {
    await this._rpc('ledger_add', { p_code: code, p_expense: expense });
  };
  CloudStore.prototype.ledgerUpdate = async function (code, id, expense) {
    await this._rpc('ledger_update', { p_code: code, p_expense_id: id, p_expense: expense });
  };
  CloudStore.prototype.ledgerRemove = async function (code, id) {
    await this._rpc('ledger_remove', { p_code: code, p_expense_id: id });
  };
  CloudStore.prototype.vote = async function (code, personId, venue, vote) {
    await this._rpc('vote', {
      p_code: code, p_person_id: personId, p_venue_id: venue.id, p_venue: venue, p_vote: vote,
    });
  };
  // Take a vote back (Undo). The unvote RPC deletes the row; the votes delete
  // trigger broadcasts "changed" on room:<code>, so everyone refreshes.
  CloudStore.prototype.unvote = async function (code, personId, venueId) {
    await this._rpc('unvote', { p_code: code, p_person_id: personId, p_venue_id: venueId });
  };
  // Realtime only sends broadcasts while the socket is up, so anything that happened
  // while it was down (phone asleep, wifi drop) would be missed. Reload the room
  // whenever the channel comes back (SUBSCRIBED after the first time) or reports
  // trouble; realtime-js rejoins by itself after CHANNEL_ERROR / TIMED_OUT, but
  // a CLOSED channel stays closed, so rebuild it with a growing delay.
  // Fallback: while the channel is not SUBSCRIBED (error / timed out / closed, or
  // never subscribed within joinWaitMs) onChange() is also called every pollMs, and
  // that stops as soon as it is SUBSCRIBED again or the caller unsubscribes.
  // Bursts of "changed" signals are collapsed: the first one reloads at once, the
  // rest inside debounceMs produce a single trailing reload.
  // opts (tests only): {debounceMs, pollMs, joinWaitMs}.
  CloudStore.prototype.subscribe = function (code, onChange, opts) {
    opts = opts || {};
    var DEBOUNCE = opts.debounceMs != null ? opts.debounceMs : 800;
    var POLL = opts.pollMs != null ? opts.pollMs : 20000;
    var JOIN_WAIT = opts.joinWaitMs != null ? opts.joinWaitMs : 10000;
    var db = this.db, ch = null, stopped = false, joinedOnce = false, retryTimer = 0, delay = 2000;
    var live = false, pollTimer = 0, joinTimer = 0, lastFire = -Infinity, trailTimer = 0;

    function fire() {                        // rate limit: at most one onChange per DEBOUNCE ms
      if (stopped) return;
      var now = Date.now();
      if (now - lastFire >= DEBOUNCE) { lastFire = now; onChange(); return; }
      if (trailTimer) return;                // a trailing reload is already queued
      trailTimer = setTimeout(function () {
        trailTimer = 0;
        if (stopped) return;
        lastFire = Date.now();
        onChange();
      }, DEBOUNCE - (now - lastFire));
    }
    function startPolling() {
      if (stopped || live || pollTimer) return;
      pollTimer = setInterval(fire, POLL);
    }
    function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = 0; } }
    function join() {
      ch = db.channel('room:' + code);
      ch.on('broadcast', { event: 'changed' }, fire);
      var mine = ch;
      clearTimeout(joinTimer);
      if (!live) joinTimer = setTimeout(function () { if (!live) startPolling(); }, JOIN_WAIT);
      ch.subscribe(function (status) {
        if (stopped || mine !== ch) return;
        if (status === 'SUBSCRIBED') {
          delay = 2000;
          live = true;
          clearTimeout(joinTimer);
          stopPolling();
          if (joinedOnce) fire();            // back after a drop: catch up on what we missed
          joinedOnce = true;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          live = false; startPolling();
          fire();
        } else if (status === 'CLOSED') {
          live = false; startPolling();
          fire();
          clearTimeout(retryTimer);
          retryTimer = setTimeout(function () {
            if (stopped || mine !== ch) return;
            ch = null;                     // so the CLOSED this removal fires is ignored
            db.removeChannel(mine);
            join();
          }, delay);
          delay = Math.min(delay * 2, 60000);
        }
      });
    }
    join();
    return function () {
      stopped = true;
      clearTimeout(retryTimer); clearTimeout(joinTimer); clearTimeout(trailTimer); stopPolling();
      if (ch) db.removeChannel(ch);
    };
  };

  // ---------------------------------------------------------------- local
  var KEY = 'pintu_nyc_rooms_v1';
  function LocalStore() {
    this.mode = 'local';
    this.bc = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pintu-nyc') : null;
  }
  LocalStore.prototype._all = function () {
    try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; }
  };
  LocalStore.prototype._save = function (all, code) {
    try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { /* private mode: in-memory only */ }
    if (this.bc) this.bc.postMessage(code);
    this._emit(code);
  };
  LocalStore.prototype._emit = function (code) {
    (this._subs || []).forEach(function (s) { if (s.code === code) s.fn(); });
  };
  LocalStore.prototype._room = function (code) {
    var all = this._all();
    if (!all[code]) throw new Error('Room not found');
    return all;
  };
  // Each saved room may carry `admin` (the organizer token, this browser only). load() never returns it.
  LocalStore.prototype.createRoom = async function (name, admin) {
    var all = this._all(), code = newCode();
    while (all[code]) code = newCode();
    all[code] = { room: { code: code, name: name, meet: null, bill: null, created_at: new Date().toISOString() },
      people: [], votes: [], admin: admin || null };
    this._save(all, code);
    return code;
  };
  LocalStore.prototype.load = async function (code) {
    var r = this._all()[code];
    if (!r) return null;
    var copy = JSON.parse(JSON.stringify(r));
    return { room: copy.room, people: copy.people, votes: copy.votes };
  };
  // Local mode: the room is removed from this browser. A room that has a token needs the matching one.
  LocalStore.prototype.deleteRoom = async function (code, admin) {
    var all = this._all(), r = all[code];
    if (!r) return false;
    if (r.admin && r.admin !== admin) return false;
    delete all[code];
    this._save(all, code);
    return true;
  };
  // Same three operations as CloudStore, applied to the local bill (same checks as the RPCs).
  LocalStore.prototype._ledgerApply = function (code, op, id, expense) {
    var all = this._room(code), r = all[code];
    if (op !== 'remove') {
      if (!expense || typeof expense !== 'object' || expense.id !== id) throw new Error('expense id does not match');
      if (typeof expense.cents !== 'number' || expense.cents !== Math.trunc(expense.cents) ||
          expense.cents < 1 || expense.cents > 1000000000) throw new Error('expense amount is invalid');
    }
    var b = (r.room.bill && typeof r.room.bill === 'object') ? r.room.bill : {};
    var exps = Array.isArray(b.expenses) ? b.expenses : [];
    var i = exps.findIndex(function (x) { return x && x.id === id; });
    if (op === 'add') { if (i >= 0) exps[i] = expense; else exps.push(expense); }
    else if (op === 'update') { if (i < 0) throw new Error('Expense not found'); exps[i] = expense; }
    else exps = exps.filter(function (x) { return !(x && x.id === id); });
    // origin defaults the way the server does it (migration 004, meet_ledger_apply).
    if (b.origin !== 'ledger' && b.origin !== 'meetup') {
      b.origin = (b.kind === 'ledger' && !r.room.meet) ? 'ledger' : 'meetup';
    }
    b.kind = 'ledger';
    b.expenses = exps;
    r.room.bill = b;
    this._save(all, code);
  };
  LocalStore.prototype.ledgerAdd = async function (code, expense) { this._ledgerApply(code, 'add', expense && expense.id, expense); };
  LocalStore.prototype.ledgerUpdate = async function (code, id, expense) { this._ledgerApply(code, 'update', id, expense); };
  LocalStore.prototype.ledgerRemove = async function (code, id) { this._ledgerApply(code, 'remove', id, null); };
  LocalStore.prototype.addPerson = async function (code, p) {
    var all = this._room(code);
    var row = { id: uuid(), room_code: code, name: p.name, origin: p.origin || null, venmo: p.venmo || null, created_at: new Date().toISOString() };
    all[code].people.push(row);
    this._save(all, code);
    return row;
  };
  LocalStore.prototype._findPerson = function (all, id) {
    for (var code in all) {
      var i = all[code].people.findIndex(function (p) { return p.id === id; });
      if (i >= 0) return { code: code, i: i };
    }
    return null;
  };
  LocalStore.prototype.updatePerson = async function (id, patch) {
    var all = this._all(), f = this._findPerson(all, id);
    if (!f) return;
    Object.assign(all[f.code].people[f.i], patch);
    this._save(all, f.code);
  };
  LocalStore.prototype.removePerson = async function (id) {
    var all = this._all(), f = this._findPerson(all, id);
    if (!f) return;
    all[f.code].people.splice(f.i, 1);
    all[f.code].votes = all[f.code].votes.filter(function (v) { return v.person_id !== id; });
    this._save(all, f.code);
  };
  LocalStore.prototype.updateRoom = async function (code, patch) {
    var all = this._room(code);
    Object.assign(all[code].room, patch);
    this._save(all, code);
  };
  LocalStore.prototype.vote = async function (code, personId, venue, vote) {
    var all = this._room(code), votes = all[code].votes;
    var i = votes.findIndex(function (v) { return v.person_id === personId && v.venue_id === venue.id; });
    var row = { room_code: code, person_id: personId, venue_id: venue.id, venue: venue, vote: vote };
    if (i >= 0) votes[i] = row; else votes.push(row);
    this._save(all, code);
  };
  LocalStore.prototype.unvote = async function (code, personId, venueId) {
    var all = this._room(code);
    all[code].votes = all[code].votes.filter(function (v) { return !(v.person_id === personId && v.venue_id === venueId); });
    this._save(all, code);
  };
  LocalStore.prototype.subscribe = function (code, onChange) {
    var self = this, sub = { code: code, fn: onChange };
    this._subs = (this._subs || []).concat(sub);
    var onMsg = function (e) { if (e.data === code) onChange(); };
    var onStorage = function (e) { if (e.key === KEY) onChange(); };
    if (this.bc) this.bc.addEventListener('message', onMsg);
    window.addEventListener('storage', onStorage);
    return function () {
      self._subs = self._subs.filter(function (s) { return s !== sub; });
      if (self.bc) self.bc.removeEventListener('message', onMsg);
      window.removeEventListener('storage', onStorage);
    };
  };

  function createStore(config) {
    if (config && config.SUPABASE_URL && config.SUPABASE_ANON_KEY && root.supabase) {
      return new CloudStore(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
    }
    return new LocalStore();
  }

  // Demo rooms always live here, whatever the config says (see storeFor in app.js).
  function createLocalStore() { return new LocalStore(); }

  /**
   * Restore a "Backup & restore" file (already JSON.parsed) onto this browser's trips list.
   * Accepts v1 (a bare array of trips) and v2 ({app, version:2, trips, me:{CODE: personId}, name}).
   * `current` is the trips list now; `knownMe(code)` says whether this browser already knows who
   * you are in that room (those are never overwritten). Pure: returns what to write, or throws
   * when the file isn't an OurStop backup.
   * -> {trips, added, me: {CODE: id to set}, name: string|null}
   */
  function parseBackup(data, current, knownMe) {
    var incoming = Array.isArray(data) ? data : (data && data.trips);
    if (!Array.isArray(incoming)) throw new Error('not an OurStop backup');
    var CODE = /^[A-Z0-9]{6,10}$/, byCode = {}, added = 0;
    (current || []).forEach(function (t) { if (t && t.code) byCode[t.code] = t; });
    incoming.forEach(function (t) {
      if (!t || typeof t.code !== 'string' || !CODE.test(t.code)) return;
      var cur = byCode[t.code], last = typeof t.lastOpened === 'number' ? t.lastOpened : 0;
      if (!cur) added++;
      if (!cur || last > (cur.lastOpened || 0)) {
        byCode[t.code] = { code: t.code, name: String(t.name || 'Trip').slice(0, 60),
          kind: t.kind === 'ledger' ? 'ledger' : 'meetup', lastOpened: last };
      }
    });
    var trips = Object.keys(byCode).map(function (k) { return byCode[k]; })
      .sort(function (a, b) { return (b.lastOpened || 0) - (a.lastOpened || 0); }).slice(0, 200);
    var ids = (!Array.isArray(data) && data.me && typeof data.me === 'object') ? data.me : {}, me = {};
    Object.keys(ids).forEach(function (code) {
      var id = ids[code];
      if (!CODE.test(code) || typeof id !== 'string' || !id || id.length > 64 || (knownMe && knownMe(code))) return;
      me[code] = id;
    });
    var name = (!Array.isArray(data) && typeof data.name === 'string' && data.name.trim()) ? data.name.trim().slice(0, 40) : null;
    return { trips: trips, added: added, me: me, name: name };
  }

  root.PintuStore = { createStore: createStore, createLocalStore: createLocalStore, newCode: newCode, parseBackup: parseBackup,
    newAdminToken: newAdminToken, splitAdminHash: splitAdminHash };
})(window);
