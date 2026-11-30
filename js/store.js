/* Pintu NYC — data store.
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
  // Prefixed so they can share a Supabase project with other apps' tables.
  var T = { rooms: 'meet_rooms', people: 'meet_people', votes: 'meet_votes' };

  function newCode() {
    var bytes = new Uint8Array(6), s = '';
    (root.crypto || window.crypto).getRandomValues(bytes);
    for (var i = 0; i < 6; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
    return s;
  }

  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
  }

  // ---------------------------------------------------------------- cloud
  function CloudStore(url, key) {
    this.mode = 'cloud';
    this.db = root.supabase.createClient(url, key, { auth: { persistSession: false } });
  }
  CloudStore.prototype._check = function (res) {
    if (res.error) throw new Error(res.error.message);
    return res.data;
  };
  CloudStore.prototype.createRoom = async function (name) {
    for (var attempt = 0; attempt < 5; attempt++) {
      var code = newCode();
      var res = await this.db.from(T.rooms).insert({ code: code, name: name });
      if (!res.error) return code;
      if (res.error.code !== '23505') throw new Error(res.error.message); // 23505 = taken
    }
    throw new Error('Could not create a room code, please try again.');
  };
  CloudStore.prototype.load = async function (code) {
    var r = await Promise.all([
      this.db.from(T.rooms).select('*').eq('code', code).maybeSingle(),
      this.db.from(T.people).select('*').eq('room_code', code).order('created_at'),
      this.db.from(T.votes).select('*').eq('room_code', code),
    ]);
    var room = this._check(r[0]);
    if (!room) return null;
    return { room: room, people: this._check(r[1]), votes: this._check(r[2]) };
  };
  CloudStore.prototype.addPerson = async function (code, p) {
    var row = { id: uuid(), room_code: code, name: p.name, origin: p.origin || null, venmo: p.venmo || null };
    this._check(await this.db.from(T.people).insert(row));
    return row;
  };
  CloudStore.prototype.updatePerson = async function (id, patch) {
    this._check(await this.db.from(T.people).update(patch).eq('id', id));
  };
  CloudStore.prototype.removePerson = async function (id) {
    this._check(await this.db.from(T.people).delete().eq('id', id));
  };
  CloudStore.prototype.updateRoom = async function (code, patch) {
    this._check(await this.db.from(T.rooms).update(patch).eq('code', code));
  };
  CloudStore.prototype.vote = async function (code, personId, venue, vote) {
    this._check(await this.db.from(T.votes).upsert(
      { room_code: code, person_id: personId, venue_id: venue.id, venue: venue, vote: vote },
      { onConflict: 'person_id,venue_id' }));
  };
  // Realtime only sends changes while the socket is up, so anything that happened
  // while it was down (phone asleep, wifi drop) would be missed. Reload the room
  // whenever the channel comes back (SUBSCRIBED after the first time) or reports
  // trouble; realtime-js rejoins by itself after CHANNEL_ERROR / TIMED_OUT, but
  // a CLOSED channel stays closed, so rebuild it with a growing delay.
  // Take a vote back (Undo). Realtime can't filter DELETE events by room, so the
  // room row is touched afterwards (code set to itself) to wake everyone's refresh.
  CloudStore.prototype.unvote = async function (code, personId, venueId) {
    this._check(await this.db.from(T.votes).delete().eq('person_id', personId).eq('venue_id', venueId));
    this._check(await this.db.from(T.rooms).update({ code: code }).eq('code', code));
  };
  CloudStore.prototype.subscribe = function (code, onChange) {
    var db = this.db, ch = null, stopped = false, joinedOnce = false, retryTimer = 0, delay = 2000;
    function join() {
      ch = db.channel('room-' + code);
      ['rooms', 'people', 'votes'].forEach(function (kind) {
        ch.on('postgres_changes',
          { event: '*', schema: 'public', table: T[kind], filter: (kind === 'rooms' ? 'code' : 'room_code') + '=eq.' + code },
          function () { onChange(); });
      });
      var mine = ch;
      ch.subscribe(function (status) {
        if (stopped || mine !== ch) return;
        if (status === 'SUBSCRIBED') {
          delay = 2000;
          if (joinedOnce) onChange();     // back after a drop: catch up on what we missed
          joinedOnce = true;
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          onChange();
        } else if (status === 'CLOSED') {
          onChange();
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
    return function () { stopped = true; clearTimeout(retryTimer); if (ch) db.removeChannel(ch); };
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
  LocalStore.prototype.createRoom = async function (name) {
    var all = this._all(), code = newCode();
    while (all[code]) code = newCode();
    all[code] = { room: { code: code, name: name, meet: null, bill: null, created_at: new Date().toISOString() }, people: [], votes: [] };
    this._save(all, code);
    return code;
  };
  LocalStore.prototype.load = async function (code) {
    var r = this._all()[code];
    return r ? JSON.parse(JSON.stringify(r)) : null;
  };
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
   * when the file isn't a Pintu backup.
   * -> {trips, added, me: {CODE: id to set}, name: string|null}
   */
  function parseBackup(data, current, knownMe) {
    var incoming = Array.isArray(data) ? data : (data && data.trips);
    if (!Array.isArray(incoming)) throw new Error('not a Pintu backup');
    var CODE = /^[A-Z0-9]{6}$/, byCode = {}, added = 0;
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

  root.PintuStore = { createStore: createStore, createLocalStore: createLocalStore, newCode: newCode, parseBackup: parseBackup };
})(window);
