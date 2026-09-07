/*
 * Supabase-backed compatibility gateway for the old CloudBase roomGateway.
 * The browser only sends a Supabase Auth access token. The secret key
 * is read here, never bundled into the client, and every operation is gated
 * by an active membership plus the caller's membership epoch.
 */
'use strict';

const crypto = require('node:crypto');

const ACTIONS = new Set([
  'create', 'join', 'getRoom', 'listMyRooms', 'leave', 'disband',
  'setMeetupPoint', 'syncMeetupPoints', 'publishDecisionCandidates', 'setDecisionVote',
  'confirmDecisionCandidate', 'reopenDecision', 'syncLedger'
]);
const JOIN_WINDOW_MS = 60_000;
const JOIN_MAX_FAILURES = 12;
const joinFailures = new Map();
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function env() {
  return {
    url: String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, ''),
    key: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  };
}

function response(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-origin', process.env.ALLOWED_ORIGIN || '*');
  res.setHeader('access-control-allow-headers', 'content-type, authorization');
  res.setHeader('access-control-allow-methods', 'POST, OPTIONS');
  res.end(JSON.stringify(body));
}

function ok(res, data) { return response(res, 200, { ok: true, data }); }
function fail(res, status, code, message) { return response(res, status, { ok: false, code, message }); }

function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 250_000) reject(Object.assign(new Error('Request is too large.'), { code: 'PAYLOAD_TOO_LARGE' }));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (_) { reject(Object.assign(new Error('Invalid JSON.'), { code: 'INVALID_JSON' })); }
    });
    req.on('error', reject);
  });
}

async function supabaseRequest(method, path, body) {
  const cfg = env();
  if (!cfg.url || !cfg.key) throw Object.assign(new Error('Supabase is not configured.'), { code: 'ROOMS_NOT_CONFIGURED' });
  const headers = { apikey: cfg.key, accept: 'application/json' };
  if (!cfg.key.startsWith('sb_secret_')) headers.authorization = `Bearer ${cfg.key}`;
  if (body !== undefined) { headers['content-type'] = 'application/json'; headers.prefer = 'return=representation'; }
  const result = await fetch(`${cfg.url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await result.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  if (!result.ok) {
    const error = new Error(data && (data.message || data.error_description || data.error) || `Supabase request failed (${result.status}).`);
    error.code = 'ROOM_STORAGE_ERROR'; error.status = result.status; throw error;
  }
  return data;
}

async function authenticate(req) {
  const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (!match) throw Object.assign(new Error('Please sign in before using shared rooms.'), { code: 'AUTH_REQUIRED' });
  const cfg = env();
  if (!cfg.url || !cfg.key) throw Object.assign(new Error('Supabase is not configured.'), { code: 'ROOMS_NOT_CONFIGURED' });
  const userResponse = await fetch(`${cfg.url}/auth/v1/user`, {
    headers: { apikey: cfg.key, authorization: `Bearer ${match[1]}` }
  });
  if (!userResponse.ok) throw Object.assign(new Error('Your room session expired. Please try again.'), { code: 'AUTH_EXPIRED' });
  const user = await userResponse.json();
  if (!user || !user.id) throw Object.assign(new Error('Invalid room session.'), { code: 'AUTH_REQUIRED' });
  return { uid: String(user.id), token: match[1] };
}

function randomCode() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  return code;
}
function epoch() { return crypto.randomBytes(18).toString('base64url'); }
function roomId() { return crypto.randomUUID(); }
function nowIso() { return new Date().toISOString(); }
function cleanName(value) {
  const name = String(value || '').trim();
  if (!name || name.length > 60) throw Object.assign(new Error('Enter a name up to 60 characters.'), { code: 'INVALID_NAME' });
  return name;
}
function cleanCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z2-9]{6,12}$/.test(code)) throw Object.assign(new Error('Enter a valid room code.'), { code: 'INVALID_ROOM_CODE' });
  return code;
}
function baseState(code, toolType, name, clientRequestId) {
  return {
    code, toolType, name, clientRequestId: String(clientRequestId || ''),
    members: [],
    meetup: { people: [], decision: { roundId: '', revision: 0, state: 'open', candidates: [], votes: [], confirmedCandidateId: '' } },
    ledger: { name, members: [], expenses: [], memberTombstones: {}, expenseTombstones: {}, nextMemberId: 1, nextExpenseId: 1, revision: 0 }
  };
}
function roomPath(id, select = '*') { return `/rest/v1/rooms?id=eq.${encodeURIComponent(id)}&select=${encodeURIComponent(select)}`; }
async function getRoom(id) {
  const rows = await supabaseRequest('GET', roomPath(id));
  return Array.isArray(rows) ? rows[0] || null : null;
}
async function getByCode(code) {
  const rows = await supabaseRequest('GET', `/rest/v1/rooms?code=eq.${encodeURIComponent(code)}&select=*`);
  return Array.isArray(rows) ? rows[0] || null : null;
}
async function getMembership(roomIdValue, uid, activeOnly = true) {
  const active = activeOnly ? '&active=eq.true' : '';
  const rows = await supabaseRequest('GET', `/rest/v1/room_memberships?room_id=eq.${encodeURIComponent(roomIdValue)}&uid=eq.${encodeURIComponent(uid)}${active}&select=*`);
  return Array.isArray(rows) ? rows[0] || null : null;
}
async function getMembers(roomIdValue) {
  const rows = await supabaseRequest('GET', `/rest/v1/room_memberships?room_id=eq.${encodeURIComponent(roomIdValue)}&active=eq.true&select=*`);
  return Array.isArray(rows) ? rows : [];
}
function publicMember(member, includeEpoch) {
  const value = { uid: member.uid, name: member.display_name, role: member.role, isOwner: member.role === 'owner' };
  if (includeEpoch) value.membershipEpoch = member.membership_epoch;
  return value;
}
function publicRoom(row, members) {
  const state = row.state && typeof row.state === 'object' ? row.state : {};
  const room = Object.assign({}, state, { id: row.id, docId: row.id, code: row.code, toolType: row.tool_type, name: row.name, revision: Number(row.revision || 0), members: members.map(member => publicMember(member, false)) });
  if (room.meetup && !Array.isArray(room.meetup.people)) room.meetup.people = [];
  return room;
}
function publicData(row, member, members) {
  const toolType = row.tool_type === 'ledger' ? 'ledger' : 'midpoint';
  return { docId: row.id, code: row.code, type: toolType, toolType, room: publicRoom(row, members), viewer: member ? publicMember(member, true) : null };
}
async function requireMembership(payload, user, allowClosed = false) {
  const docId = String(payload.docId || '').trim();
  if (!docId) throw Object.assign(new Error('Room id is required.'), { code: 'ROOM_ID_REQUIRED' });
  const row = await getRoom(docId);
  if (!row || (!allowClosed && row.status !== 'active')) throw Object.assign(new Error('Room not found or already closed.'), { code: 'ROOM_NOT_FOUND' });
  const member = await getMembership(row.id, user.uid);
  if (!member) throw Object.assign(new Error('You are not a member of this room.'), { code: 'NOT_A_MEMBER' });
  if (payload.membershipEpoch && String(payload.membershipEpoch) !== String(member.membership_epoch)) throw Object.assign(new Error('This room session is stale. Refresh and try again.'), { code: 'MEMBERSHIP_EPOCH_MISMATCH' });
  const members = await getMembers(row.id);
  return { row, member, members };
}
async function updateRoom(row, state, revision) {
  const rows = await supabaseRequest('PATCH', `${roomPath(row.id)}&revision=eq.${encodeURIComponent(String(row.revision || 0))}`, { state, revision, updated_at: nowIso() });
  if (!Array.isArray(rows) || !rows.length) throw Object.assign(new Error('The room changed elsewhere. Refresh and try again.'), { code: 'REVISION_CONFLICT' });
  return rows[0];
}
function guardRevision(row, payload) {
  const state = row.state || {};
  const current = state.meetup && state.meetup.decision || {};
  if (payload.roundId && String(payload.roundId) !== String(current.roundId || '')) throw Object.assign(new Error('The decision round changed. Refresh and try again.'), { code: 'REVISION_CONFLICT' });
  if (payload.revision !== undefined && Number(payload.revision) !== Number(current.revision || 0)) throw Object.assign(new Error('The decision changed. Refresh and try again.'), { code: 'REVISION_CONFLICT' });
}
function checkJoinRate(req, code) {
  const key = `${req.headers['x-forwarded-for'] || req.socket && req.socket.remoteAddress || 'unknown'}:${code}`;
  const current = joinFailures.get(key) || { at: Date.now(), count: 0 };
  if (Date.now() - current.at > JOIN_WINDOW_MS) { joinFailures.delete(key); return; }
  if (current.count >= JOIN_MAX_FAILURES) throw Object.assign(new Error('Too many failed attempts. Please wait a minute.'), { code: 'RATE_LIMITED' });
}
function noteJoinFailure(req, code) {
  const key = `${req.headers['x-forwarded-for'] || req.socket && req.socket.remoteAddress || 'unknown'}:${code}`;
  const current = joinFailures.get(key) || { at: Date.now(), count: 0 };
  current.count += 1; joinFailures.set(key, current);
}

function replaceOwnedMeetupPoints(existingPoints, ownerUid, ownerName, requestedPoints) {
  const existing = Array.isArray(existingPoints) ? existingPoints : [];
  const requested = Array.isArray(requestedPoints) ? requestedPoints : [];
  if (requested.length > 8) throw Object.assign(new Error('You can add up to 8 starting points.'), { code: 'TOO_MANY_POINTS' });
  const seenPointIds = new Set();
  const owned = requested.map((raw) => {
    const point = raw && typeof raw === 'object' ? raw : {};
    const lat = Number(point.lat); const lng = Number(point.lng); const address = String(point.address || point.label || '').trim();
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180 || !address || address.length > 240) {
      throw Object.assign(new Error('Each starting point needs a valid address and location.'), { code: 'INVALID_POINT' });
    }
    const requestedId = String(point.pointId || '').trim();
    if (requestedId && !/^[A-Za-z0-9_-]{1,80}$/.test(requestedId)) throw Object.assign(new Error('Invalid starting point identifier.'), { code: 'INVALID_POINT' });
    const pointId = requestedId || `point-${crypto.randomUUID()}`;
    if (seenPointIds.has(pointId)) throw Object.assign(new Error('Starting point identifiers must be unique.'), { code: 'INVALID_POINT' });
    seenPointIds.add(pointId);
    return { pointId, uid: String(ownerUid), name: String(ownerName), address, lat, lng, color: String(point.color || '#3E6E8E') };
  });
  const others = existing.filter(point => !point || point.uid !== String(ownerUid));
  return others.concat(owned);
}

async function execute(req, action, payload, user) {
  if (action === 'create') {
    const type = payload.room && payload.room.toolType || payload.type || 'midpoint';
    if (!['midpoint', 'ledger'].includes(type)) throw Object.assign(new Error('Unsupported room type.'), { code: 'INVALID_ROOM_TYPE' });
    const name = cleanName(payload.room && payload.room.members && payload.room.members[0] && payload.room.members[0].name || payload.name);
    let code; let existing;
    for (let attempt = 0; attempt < 4; attempt += 1) { code = randomCode(); existing = await getByCode(code); if (!existing) break; }
    if (existing) throw Object.assign(new Error('Could not allocate a room code. Try again.'), { code: 'ROOM_CREATE_FAILED' });
    const id = roomId(); const state = baseState(code, type, payload.room && payload.room.name || `${name}'s ${type === 'ledger' ? 'ledger' : 'meetup'}`, payload.clientRequestId);
    const requestId = String(payload.clientRequestId || '').trim();
    if (requestId) {
      const previousRows = await supabaseRequest('GET', `/rest/v1/rooms?owner_uid=eq.${encodeURIComponent(user.uid)}&client_request_id=eq.${encodeURIComponent(requestId)}&select=*`);
      if (Array.isArray(previousRows) && previousRows[0]) {
        const previousMember = await getMembership(previousRows[0].id, user.uid);
        return publicData(previousRows[0], previousMember, await getMembers(previousRows[0].id));
      }
    }
    let roomRows;
    try {
      roomRows = await supabaseRequest('POST', '/rest/v1/rooms', { id, code, tool_type: type, name: state.name, owner_uid: user.uid, client_request_id: requestId || null, state, revision: 0 });
    } catch (error) {
      if (requestId) {
        const previousRows = await supabaseRequest('GET', `/rest/v1/rooms?owner_uid=eq.${encodeURIComponent(user.uid)}&client_request_id=eq.${encodeURIComponent(requestId)}&select=*`);
        if (Array.isArray(previousRows) && previousRows[0]) {
          const previousMember = await getMembership(previousRows[0].id, user.uid);
          return publicData(previousRows[0], previousMember, await getMembers(previousRows[0].id));
        }
      }
      throw error;
    }
    const row = Array.isArray(roomRows) && roomRows[0] || { id, code, tool_type: type, name: state.name, state, revision: 0, status: 'active' };
    let memberRows;
    try {
      memberRows = await supabaseRequest('POST', '/rest/v1/room_memberships', { room_id: id, uid: user.uid, display_name: name, role: 'owner', membership_epoch: epoch(), active: true });
    } catch (error) {
      try { await supabaseRequest('DELETE', `/rest/v1/rooms?id=eq.${encodeURIComponent(id)}`); } catch (_) {}
      throw error;
    }
    return publicData(row, Array.isArray(memberRows) && memberRows[0], [Array.isArray(memberRows) && memberRows[0]]);
  }
  if (action === 'join') {
    const code = cleanCode(payload.code); checkJoinRate(req, code);
    const name = cleanName(payload.name);
    const row = await getByCode(code);
    if (!row || row.status !== 'active') { noteJoinFailure(req, code); throw Object.assign(new Error('Room not found or already closed.'), { code: 'ROOM_NOT_FOUND' }); }
    let member = await getMembership(row.id, user.uid, true);
    if (!member) {
      const previous = await getMembership(row.id, user.uid, false);
      const rows = previous
        ? await supabaseRequest('PATCH', `/rest/v1/room_memberships?id=eq.${encodeURIComponent(previous.id)}`, { display_name: name, membership_epoch: epoch(), active: true, left_at: null })
        : await supabaseRequest('POST', '/rest/v1/room_memberships', { room_id: row.id, uid: user.uid, display_name: name, role: 'member', membership_epoch: epoch(), active: true });
      member = Array.isArray(rows) && rows[0];
    }
    return publicData(row, member, await getMembers(row.id));
  }
  if (action === 'listMyRooms') {
    const memberships = await supabaseRequest('GET', `/rest/v1/room_memberships?uid=eq.${encodeURIComponent(user.uid)}&active=eq.true&select=*`);
    const rooms = [];
    for (const membership of (Array.isArray(memberships) ? memberships : []).slice(0, Math.min(Number(payload.limit) || 50, 50))) {
      const row = await getRoom(membership.room_id); if (row && row.status === 'active') rooms.push(publicData(row, membership, await getMembers(row.id)));
    }
    return { rooms };
  }
  const membershipContext = await requireMembership(payload, user, action === 'leave' || action === 'disband');
  const { row, member, members } = membershipContext;
  if (action === 'getRoom') return publicData(row, member, members);
  if ((action === 'setMeetupPoint' || action === 'syncMeetupPoints') && row.tool_type !== 'midpoint') throw Object.assign(new Error('Starting points are only available in meetup rooms.'), { code: 'WRONG_ROOM_TYPE' });
  if (action === 'leave') {
    await supabaseRequest('PATCH', `/rest/v1/room_memberships?id=eq.${encodeURIComponent(member.id)}`, { active: false, left_at: nowIso(), membership_epoch: epoch() });
    return { left: true, docId: row.id };
  }
  if (action === 'disband') {
    if (member.role !== 'owner') throw Object.assign(new Error('Only the room owner can close this room.'), { code: 'OWNER_REQUIRED' });
    await supabaseRequest('PATCH', roomPath(row.id), { status: 'closed', closed_at: nowIso(), updated_at: nowIso() });
    return { closed: true, docId: row.id };
  }
  const state = Object.assign({}, row.state || {});
  if (action === 'setMeetupPoint') {
    const point = Object.assign({}, payload.person || {}, { uid: user.uid, name: member.display_name });
    if (!Number.isFinite(Number(point.lat)) || !Number.isFinite(Number(point.lng))) throw Object.assign(new Error('A valid location is required.'), { code: 'INVALID_POINT' });
    const meetup = Object.assign({}, state.meetup || {}); const people = Array.isArray(meetup.people) ? meetup.people.slice() : [];
    const requestedId = String(point.pointId || '').trim();
    if (requestedId && !/^[A-Za-z0-9_-]{1,80}$/.test(requestedId)) throw Object.assign(new Error('Invalid starting point identifier.'), { code: 'INVALID_POINT' });
    const pointId = requestedId || 'legacy'; point.pointId = pointId;
    const index = people.findIndex(item => item && item.uid === user.uid && String(item.pointId || 'legacy') === pointId); if (index >= 0) people[index] = Object.assign({}, people[index], point); else if (people.filter(item => item && item.uid === user.uid).length < 8) people.push(point); else throw Object.assign(new Error('You can add up to 8 starting points.'), { code: 'TOO_MANY_POINTS' });
    state.meetup = Object.assign(meetup, { people });
  } else if (action === 'syncMeetupPoints') {
    const meetup = Object.assign({}, state.meetup || {});
    meetup.people = replaceOwnedMeetupPoints(meetup.people, user.uid, member.display_name, payload.points);
    state.meetup = meetup;
  } else if (action === 'publishDecisionCandidates') {
    const candidates = Array.isArray(payload.candidates) ? payload.candidates.slice(0, 30) : [];
    if (!candidates.length) throw Object.assign(new Error('At least one place is required.'), { code: 'INVALID_CANDIDATES' });
    const meetup = Object.assign({}, state.meetup || {}); const current = Object.assign({}, meetup.decision || {}); guardRevision(row, payload);
    meetup.decision = { roundId: epoch(), revision: Number(current.revision || 0) + 1, state: 'open', candidates, votes: [], confirmedCandidateId: '' }; state.meetup = meetup;
  } else if (action === 'setDecisionVote') {
    if (!['want', 'ok', 'no'].includes(payload.value) || !payload.candidateId) throw Object.assign(new Error('Invalid vote.'), { code: 'INVALID_VOTE' });
    const meetup = Object.assign({}, state.meetup || {}); const current = Object.assign({}, meetup.decision || {}); guardRevision(row, payload);
    const votes = Array.isArray(current.votes) ? current.votes.filter(v => !(v.uid === user.uid && v.candidateId === payload.candidateId)) : [];
    votes.push({ uid: user.uid, candidateId: String(payload.candidateId), value: payload.value, updatedAt: Date.now() }); current.votes = votes; current.revision = Number(current.revision || 0) + 1; meetup.decision = current; state.meetup = meetup;
  } else if (action === 'confirmDecisionCandidate') {
    if (member.role !== 'owner') throw Object.assign(new Error('Only the room owner can confirm a place.'), { code: 'OWNER_REQUIRED' });
    const meetup = Object.assign({}, state.meetup || {}); const current = Object.assign({}, meetup.decision || {}); guardRevision(row, payload);
    if (!current.candidates.some(candidate => candidate && candidate.id === payload.candidateId)) throw Object.assign(new Error('That place is not in this round.'), { code: 'INVALID_CANDIDATE' });
    current.confirmedCandidateId = String(payload.candidateId); current.state = 'confirmed'; current.revision = Number(current.revision || 0) + 1; meetup.decision = current; state.meetup = meetup;
  } else if (action === 'reopenDecision') {
    if (member.role !== 'owner') throw Object.assign(new Error('Only the room owner can reopen a place choice.'), { code: 'OWNER_REQUIRED' });
    const meetup = Object.assign({}, state.meetup || {}); const current = Object.assign({}, meetup.decision || {}); current.state = 'open'; current.confirmedCandidateId = ''; current.revision = Number(current.revision || 0) + 1; meetup.decision = current; state.meetup = meetup;
  } else if (action === 'syncLedger') {
    if (!payload.ledger || typeof payload.ledger !== 'object') throw Object.assign(new Error('Ledger data is required.'), { code: 'INVALID_LEDGER' });
    const ledger = JSON.parse(JSON.stringify(payload.ledger));
    if (JSON.stringify(ledger).length > 200_000) throw Object.assign(new Error('Ledger is too large.'), { code: 'PAYLOAD_TOO_LARGE' });
    ledger.updatedBy = user.uid; ledger.updatedAt = Date.now(); ledger.revision = Number(ledger.revision || 0) + 1; state.ledger = ledger; state.name = ledger.name || state.name;
  } else throw Object.assign(new Error('Unsupported room action.'), { code: 'ACTION_NOT_ALLOWED' });
  const updated = await updateRoom(row, state, Number(row.revision || 0) + 1);
  return action === 'syncLedger' ? { ledger: updated.state.ledger, ...publicData(updated, member, members) } : publicData(updated, member, members);
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') return response(res, 204, {});
  if (req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST for room actions.');
  try {
    const payload = await readJson(req); const action = String(payload.action || '').trim();
    if (!ACTIONS.has(action)) return fail(res, 400, 'ACTION_NOT_ALLOWED', 'Unsupported room action.');
    const user = await authenticate(req); const data = await execute(req, action, payload, user); return ok(res, data);
  } catch (error) {
    const status = error.code === 'ROOMS_NOT_CONFIGURED' ? 503 : error.code === 'AUTH_REQUIRED' || error.code === 'AUTH_EXPIRED' ? 401 : error.code === 'ROOM_STORAGE_ERROR' ? 502 : error.code === 'RATE_LIMITED' ? 429 : error.code === 'REVISION_CONFLICT' ? 409 : error.code === 'ROOM_NOT_FOUND' || error.code === 'NOT_A_MEMBER' ? 404 : error.code === 'OWNER_REQUIRED' ? 403 : 400;
    return fail(res, status, error.code || 'ROOM_SERVICE_ERROR', error.message || 'Room service is unavailable.');
  }
}

module.exports = handler;
module.exports._test = { execute, authenticate, baseState, publicData, replaceOwnedMeetupPoints };
