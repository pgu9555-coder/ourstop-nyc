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
const LEDGER_COLORS = ['#0F3D36', '#B8842A', '#3E6E8E', '#A8506E', '#C05B3C', '#4C5C5B'];
const MAX_LEDGER_MEMBERS = 500;
const MAX_LEDGER_EXPENSES = 1000;
const MAX_LEDGER_TOMBSTONES = 2000;
const MAX_DECISION_CANDIDATES = 12;
const MUTATION_ACTIONS = new Set([
  'leave', 'disband', 'setMeetupPoint', 'syncMeetupPoints',
  'publishDecisionCandidates', 'setDecisionVote',
  'confirmDecisionCandidate', 'reopenDecision', 'syncLedger'
]);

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
  if (!name || name.length > 24) throw Object.assign(new Error('Enter a name up to 24 characters.'), { code: 'INVALID_NAME' });
  return name;
}
function cleanCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^(?:[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}|[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8})$/.test(code)) throw Object.assign(new Error('Enter a valid 6- or 8-character room code.'), { code: 'INVALID_ROOM_CODE' });
  return code;
}
function domainError(code, message) { return Object.assign(new Error(message), { code }); }
function validateMembershipEpoch(supplied, stored) {
  const incoming = typeof supplied === 'string' ? supplied.trim() : '';
  const current = typeof stored === 'string' ? stored.trim() : '';
  if (!incoming || !current || incoming.length > 128 || current.length > 128 || incoming !== current) {
    throw domainError('MEMBERSHIP_EPOCH_MISMATCH', 'This room session is stale. Refresh and try again.');
  }
  return incoming;
}
function membershipVersionKey(uid, membershipEpoch) { return crypto.createHash('sha256').update(`${String(uid || '')}\n${String(membershipEpoch || '')}`).digest('hex'); }
function normalizePointVersions(source) {
  const out = {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) return out;
  Object.keys(source).slice(0, MAX_LEDGER_MEMBERS).forEach((key) => {
    const value = Math.floor(Number(source[key]));
    if (/^[a-f0-9]{64}$/.test(key) && Number.isFinite(value) && value > 0) out[key] = value;
  });
  return out;
}
function cleanCandidateText(value, max, label, required = false) {
  if (value == null || value === '') {
    if (required) throw domainError('INVALID_CANDIDATES', `${label} is required.`);
    return '';
  }
  if (typeof value !== 'string' && typeof value !== 'number') throw domainError('INVALID_CANDIDATES', `${label} is invalid.`);
  const text = String(value).trim();
  if ((required && !text) || text.length > max) throw domainError('INVALID_CANDIDATES', `${label} is invalid.`);
  return text;
}
function cleanCandidateUrl(value, label) {
  const text = cleanCandidateText(value, 1024, label);
  if (!text) return '';
  try {
    const parsed = new URL(text);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error('unsafe');
    return parsed.href;
  } catch (_) { throw domainError('INVALID_CANDIDATES', `${label} must be a safe HTTP or HTTPS URL.`); }
}
function decisionCandidateId(name, lat, lng) {
  const normalized = `${String(name).toLocaleLowerCase('en-US')}\n${Number(lat).toFixed(6)}\n${Number(lng).toFixed(6)}`;
  return `poi_${crypto.createHash('sha256').update(normalized).digest('hex').slice(0, 24)}`;
}
function newDecisionRoundId(now = Date.now()) { return `round_${Number(now).toString(36)}_${crypto.randomBytes(10).toString('hex')}`; }
function normalizeDecisionCandidate(source, uid, now, existing) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw domainError('INVALID_CANDIDATES', 'Candidate data is invalid.');
  const name = cleanCandidateText(source.name, 80, 'Candidate name', true);
  const typeStr = cleanCandidateText(source.typeStr, 120, 'Candidate type', true);
  if (typeof source.lat !== 'number' || typeof source.lng !== 'number' || typeof source.dist !== 'number' || typeof source.isMall !== 'boolean' || typeof source.isDrink !== 'boolean') {
    throw domainError('INVALID_CANDIDATES', 'Candidate fields are invalid.');
  }
  const lat = Number(source.lat); const lng = Number(source.lng); const dist = Math.floor(Number(source.dist));
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180 || !Number.isFinite(dist) || dist < 0 || dist > 100_000) {
    throw domainError('INVALID_CANDIDATES', 'Candidate location or distance is invalid.');
  }
  const phone = cleanCandidateText(source.phone, 80, 'Candidate phone');
  if (phone && !/^[0-9+()\-\s;,]{3,80}$/.test(phone)) throw domainError('INVALID_CANDIDATES', 'Candidate phone is invalid.');
  let rating = null;
  if (source.rating !== undefined && source.rating !== null && source.rating !== '') {
    rating = Number(source.rating);
    if (!Number.isFinite(rating) || rating < 0 || rating > 5) throw domainError('INVALID_CANDIDATES', 'Candidate rating is invalid.');
    rating = Number(rating.toFixed(2));
  }
  let averageCost = null;
  if (source.averageCost !== undefined && source.averageCost !== null && source.averageCost !== '') {
    averageCost = Number(source.averageCost);
    if (!Number.isFinite(averageCost) || averageCost < 0 || averageCost > 10_000_000) throw domainError('INVALID_CANDIDATES', 'Candidate average cost is invalid.');
    averageCost = Number(averageCost.toFixed(2));
  }
  const roundedLat = Number(lat.toFixed(6)); const roundedLng = Number(lng.toFixed(6));
  const id = decisionCandidateId(name, roundedLat, roundedLng);
  const createdAt = existing && Number.isFinite(Number(existing.createdAt)) ? Math.max(0, Math.floor(Number(existing.createdAt))) : now;
  const distance = source.distance == null || source.distance === '' ? Number((dist / 1609.344).toFixed(2)) : Number(source.distance);
  if (!Number.isFinite(distance) || distance < 0 || distance > 1000) throw domainError('INVALID_CANDIDATES', 'Candidate display distance is invalid.');
  return {
    id, name, type: typeStr, typeStr, category: cleanCandidateText(source.category, 120, 'Candidate category') || typeStr,
    address: cleanCandidateText(source.address, 240, 'Candidate address'), lat: roundedLat, lng: roundedLng, dist,
    distance: Number(distance.toFixed(2)), phone, rating, averageCost,
    price: cleanCandidateText(source.price, 16, 'Candidate price'), website: cleanCandidateUrl(source.website, 'Candidate website'),
    mapsUrl: cleanCandidateUrl(source.mapsUrl, 'Candidate map URL'), openingHours: cleanCandidateText(source.openingHours, 300, 'Candidate opening hours'),
    cuisine: cleanCandidateText(source.cuisine, 120, 'Candidate cuisine'), isMall: source.isMall, isDrink: source.isDrink,
    createdBy: existing && typeof existing.createdBy === 'string' && existing.createdBy ? existing.createdBy : String(uid || ''),
    createdAt, updatedAt: now
  };
}
function normalizeDecisionCandidates(source, uid, now, existingCandidates) {
  if (!Array.isArray(source) || source.length < 1 || source.length > MAX_DECISION_CANDIDATES) throw domainError('INVALID_CANDIDATES', 'Choose between 1 and 12 candidates.');
  const existingById = new Map((Array.isArray(existingCandidates) ? existingCandidates : []).map(candidate => [candidate && candidate.id, candidate]));
  const normalized = source.map((candidate) => {
    const name = candidate && typeof candidate.name === 'string' ? candidate.name.trim() : '';
    const lat = candidate && typeof candidate.lat === 'number' ? candidate.lat : NaN;
    const lng = candidate && typeof candidate.lng === 'number' ? candidate.lng : NaN;
    const id = Number.isFinite(lat) && Number.isFinite(lng) ? decisionCandidateId(name, lat, lng) : '';
    return normalizeDecisionCandidate(candidate, uid, now, existingById.get(id));
  });
  const ids = new Set();
  if (normalized.some(candidate => ids.has(candidate.id) || !ids.add(candidate.id))) throw domainError('INVALID_CANDIDATES', 'Decision candidates must be unique.');
  return normalized;
}
function normalizeDecisionState(source, activeMembers) {
  const input = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const candidates = [];
  const candidateIds = new Set();
  (Array.isArray(input.candidates) ? input.candidates : []).slice(0, MAX_DECISION_CANDIDATES).forEach((candidate) => {
    try {
      const normalized = normalizeDecisionCandidate(candidate, candidate.createdBy || '', Number(candidate.updatedAt) || 0, candidate);
      if (!candidateIds.has(normalized.id)) { candidates.push(normalized); candidateIds.add(normalized.id); }
    } catch (_) {}
  });
  const activeUids = Array.isArray(activeMembers) ? new Set(activeMembers.map(member => String(member && member.uid || '')).filter(Boolean)) : null;
  const votes = []; const voteKeys = new Set();
  (Array.isArray(input.votes) ? input.votes : []).slice(0, candidates.length * MAX_LEDGER_MEMBERS).forEach((vote) => {
    const uid = String(vote && vote.uid || ''); const candidateId = String(vote && vote.candidateId || ''); const value = String(vote && vote.value || '');
    const key = `${candidateId}\n${uid}`;
    if (!uid || !candidateIds.has(candidateId) || !['want', 'ok', 'no'].includes(value) || activeUids && !activeUids.has(uid) || voteKeys.has(key)) return;
    voteKeys.add(key); votes.push({ uid, candidateId, value, updatedAt: Math.max(0, Math.floor(Number(vote.updatedAt) || 0)) });
  });
  const confirmedCandidateId = candidateIds.has(input.confirmedCandidateId) ? String(input.confirmedCandidateId) : '';
  return { roundId: typeof input.roundId === 'string' ? input.roundId : '', revision: Math.max(0, Math.floor(Number(input.revision) || 0)), state: confirmedCandidateId ? 'confirmed' : 'open', candidates, votes, confirmedCandidateId, confirmedAt: confirmedCandidateId ? Math.max(0, Math.floor(Number(input.confirmedAt) || 0)) : null, confirmedBy: confirmedCandidateId ? String(input.confirmedBy || '') : '' };
}
function guardDecision(payload, current, checkRevision) {
  if (!payload || typeof payload.roundId !== 'string' || payload.roundId !== current.roundId) throw domainError('REVISION_CONFLICT', 'The decision round changed. Refresh and try again.');
  if (checkRevision && (!Number.isFinite(Number(payload.revision)) || Number(payload.revision) !== Number(current.revision))) throw domainError('REVISION_CONFLICT', 'The decision changed. Refresh and try again.');
}
function applyDecisionMutation(action, currentSource, payload, actor, now = Date.now(), activeMembers) {
  const current = normalizeDecisionState(currentSource, activeMembers); const uid = String(actor && actor.uid || '');
  if (!uid) throw domainError('NOT_A_MEMBER', 'You are not a member of this room.');
  if (action === 'publishDecisionCandidates') {
    guardDecision(payload, current, true);
    if (current.state === 'confirmed') throw domainError('DECISION_CONFIRMED', 'The place is already confirmed. Reopen the decision first.');
    const candidates = normalizeDecisionCandidates(payload.candidates, uid, now, current.candidates);
    const ids = new Set(candidates.map(candidate => candidate.id));
    return { roundId: newDecisionRoundId(now), revision: current.revision + 1, state: 'open', candidates, votes: current.votes.filter(vote => ids.has(vote.candidateId)), confirmedCandidateId: '', confirmedAt: null, confirmedBy: '' };
  }
  if (action === 'setDecisionVote') {
    guardDecision(payload, current, false);
    if (current.state === 'confirmed') throw domainError('DECISION_CONFIRMED', 'The place is already confirmed. Ask the owner to reopen the decision.');
    const candidateId = String(payload.candidateId || ''); const value = payload.value === 'clear' || payload.value == null ? '' : String(payload.value);
    if (!current.candidates.some(candidate => candidate.id === candidateId) || value && !['want', 'ok', 'no'].includes(value)) throw domainError('INVALID_VOTE', 'The vote is invalid or the candidate changed.');
    const votes = current.votes.filter(vote => !(vote.uid === uid && vote.candidateId === candidateId));
    if (value) votes.push({ uid, candidateId, value, updatedAt: now });
    return Object.assign({}, current, { votes, revision: current.revision + 1 });
  }
  if (action === 'confirmDecisionCandidate') {
    if (!actor.isOwner) throw domainError('OWNER_REQUIRED', 'Only the room owner can confirm a place.');
    guardDecision(payload, current, true);
    if (current.state === 'confirmed') throw domainError('DECISION_CONFIRMED', 'The place is already confirmed.');
    const candidateId = String(payload.candidateId || '');
    if (!current.candidates.some(candidate => candidate.id === candidateId)) throw domainError('INVALID_CANDIDATE', 'That place is not in this round.');
    return Object.assign({}, current, { state: 'confirmed', confirmedCandidateId: candidateId, confirmedAt: now, confirmedBy: uid, revision: current.revision + 1 });
  }
  if (action === 'reopenDecision') {
    if (!actor.isOwner) throw domainError('OWNER_REQUIRED', 'Only the room owner can reopen a place choice.');
    guardDecision(payload, current, true);
    return { roundId: newDecisionRoundId(now), revision: current.revision + 1, state: 'open', candidates: current.candidates, votes: [], confirmedCandidateId: '', confirmedAt: null, confirmedBy: '' };
  }
  throw domainError('ACTION_NOT_ALLOWED', 'Unsupported decision action.');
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
  const displayName = state.ledger && state.ledger.name || state.name || row.name;
  const room = Object.assign({}, state, { id: row.id, docId: row.id, code: row.code, toolType: row.tool_type, name: displayName, revision: Number(row.revision || 0), members: members.map(member => publicMember(member, false)) });
  if (room.meetup && !Array.isArray(room.meetup.people)) room.meetup.people = [];
  return room;
}
function meetupPointVersion(meetupSource, uid, membershipEpoch) {
  const meetup = meetupSource && typeof meetupSource === 'object' && !Array.isArray(meetupSource) ? meetupSource : {};
  const people = Array.isArray(meetup.people) ? meetup.people : [];
  const pointVersions = normalizePointVersions(meetup.pointVersions);
  const key = membershipVersionKey(uid, membershipEpoch);
  return Math.max(
    Number(pointVersions[key] || 0),
    people.filter(point => point && point.uid === String(uid)).reduce((latest, point) => Math.max(latest, Math.floor(Number(point.updatedAt) || 0)), 0)
  );
}
function publicData(row, member, members) {
  const toolType = row.tool_type === 'ledger' ? 'ledger' : 'midpoint';
  const data = { docId: row.id, code: row.code, type: toolType, toolType, updatedAt: row.updated_at || row.created_at || '', room: publicRoom(row, members), viewer: member ? publicMember(member, true) : null };
  if (toolType === 'midpoint' && member) data.currentPointVersion = meetupPointVersion(data.room.meetup, member.uid, member.membership_epoch);
  return data;
}
async function requireMembership(payload, user, allowClosed = false, requireEpoch = false) {
  const docId = String(payload.docId || '').trim();
  if (!docId) throw Object.assign(new Error('Room id is required.'), { code: 'ROOM_ID_REQUIRED' });
  const row = await getRoom(docId);
  if (!row || (!allowClosed && row.status !== 'active')) throw Object.assign(new Error('Room not found or already closed.'), { code: 'ROOM_NOT_FOUND' });
  const member = await getMembership(row.id, user.uid);
  if (!member) throw Object.assign(new Error('You are not a member of this room.'), { code: 'NOT_A_MEMBER' });
  if (requireEpoch || payload.membershipEpoch !== undefined) validateMembershipEpoch(payload.membershipEpoch, member.membership_epoch);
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

function cloneJson(value) { return JSON.parse(JSON.stringify(value)); }
function cleanLedgerId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  const id = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id) || ['__proto__', 'prototype', 'constructor'].includes(id)) {
    throw Object.assign(new Error(`${label} identifier is invalid.`), { code: 'INVALID_LEDGER' });
  }
  return id;
}
function cleanLedgerTimestamp(value, now, label, allowExistingFuture) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number < 0) throw Object.assign(new Error(`${label} timestamp is invalid.`), { code: 'INVALID_LEDGER' });
  const integer = Math.floor(number);
  if (integer > now + 5 * 60_000) {
    if (allowExistingFuture) return now;
    throw Object.assign(new Error('Your device clock is too far ahead. Correct it and try again.'), { code: 'INVALID_LEDGER' });
  }
  return integer;
}
function normalizeLedgerTombstones(source, now, label, allowExistingFuture) {
  if (source == null) return {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error(`${label} deletion history is invalid.`), { code: 'INVALID_LEDGER' });
  const keys = Object.keys(source);
  if (keys.length > MAX_LEDGER_TOMBSTONES) throw Object.assign(new Error(`${label} deletion history is too large.`), { code: 'INVALID_LEDGER' });
  const normalized = {};
  keys.forEach((key) => {
    const id = String(cleanLedgerId(key, label)); const item = source[key];
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Object.assign(new Error(`${label} deletion history is invalid.`), { code: 'INVALID_LEDGER' });
    normalized[id] = { deletedAt: cleanLedgerTimestamp(item.deletedAt, now, `${label} deletion`, allowExistingFuture), deletedBy: String(item.deletedBy || '').slice(0, 128) || null };
  });
  return normalized;
}
function normalizeLedger(source, now, allowExistingFuture) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw Object.assign(new Error('Ledger data is required.'), { code: 'INVALID_LEDGER' });
  let serialized = '';
  try { serialized = JSON.stringify(source); } catch (_) {}
  if (!serialized || Buffer.byteLength(serialized, 'utf8') > 200_000) throw Object.assign(new Error('Ledger is too large.'), { code: 'PAYLOAD_TOO_LARGE' });
  const sourceMembers = Array.isArray(source.members) ? source.members : []; const sourceExpenses = Array.isArray(source.expenses) ? source.expenses : [];
  if (sourceMembers.length > MAX_LEDGER_MEMBERS || sourceExpenses.length > MAX_LEDGER_EXPENSES) throw Object.assign(new Error('Ledger contains too many records.'), { code: 'INVALID_LEDGER' });
  const memberIds = new Set();
  const members = sourceMembers.map((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Object.assign(new Error('Ledger member is invalid.'), { code: 'INVALID_LEDGER' });
    const id = cleanLedgerId(raw.id, 'Member'); const key = String(id); const name = String(raw.name || '').trim().slice(0, 60);
    if (!name || memberIds.has(key)) throw Object.assign(new Error('Ledger members need unique identifiers and names.'), { code: 'INVALID_LEDGER' });
    memberIds.add(key);
    const color = /^#[0-9a-f]{6}$/i.test(String(raw.color || '')) ? String(raw.color).toUpperCase() : LEDGER_COLORS[index % LEDGER_COLORS.length];
    return { id, ...(raw.uid ? { uid: String(raw.uid).slice(0, 128) } : {}), name, color, createdAt: cleanLedgerTimestamp(raw.createdAt, now, 'Member creation', allowExistingFuture), updatedAt: cleanLedgerTimestamp(raw.updatedAt || raw.createdAt, now, 'Member update', allowExistingFuture), updatedBy: String(raw.updatedBy || '').slice(0, 128) || null };
  });
  const expenseIds = new Set();
  const expenses = sourceExpenses.map((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Object.assign(new Error('Ledger expense is invalid.'), { code: 'INVALID_LEDGER' });
    const id = cleanLedgerId(raw.id, 'Expense'); const key = String(id); const desc = String(raw.desc || '').trim().slice(0, 100); const amountCents = Number(raw.amountCents);
    if (!desc || expenseIds.has(key) || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 1_000_000_000_000) throw Object.assign(new Error('Ledger expense is invalid.'), { code: 'INVALID_LEDGER' });
    expenseIds.add(key);
    const payerId = cleanLedgerId(raw.payerId, 'Payer'); const splitIds = [];
    if (!Array.isArray(raw.splitIds) || !raw.splitIds.length) throw Object.assign(new Error('Choose at least one person to share each expense.'), { code: 'INVALID_LEDGER' });
    raw.splitIds.forEach((value) => { const cleaned = cleanLedgerId(value, 'Split member'); if (!splitIds.some(current => String(current) === String(cleaned))) splitIds.push(cleaned); });
    return { id, desc, amountCents, payerId, splitIds, createdAt: cleanLedgerTimestamp(raw.createdAt, now, 'Expense creation', allowExistingFuture), updatedAt: cleanLedgerTimestamp(raw.updatedAt || raw.createdAt, now, 'Expense update', allowExistingFuture), updatedBy: String(raw.updatedBy || '').slice(0, 128) || null };
  });
  const validMembers = new Set(members.map(member => String(member.id)));
  expenses.forEach((expense) => { if (!validMembers.has(String(expense.payerId)) || expense.splitIds.some(id => !validMembers.has(String(id)))) throw Object.assign(new Error('An expense references a removed member.'), { code: 'INVALID_LEDGER' }); });
  return { name: String(source.name || '').trim().slice(0, 60), nameUpdatedAt: cleanLedgerTimestamp(source.nameUpdatedAt, now, 'Ledger name update', allowExistingFuture), members, expenses, memberTombstones: normalizeLedgerTombstones(source.memberTombstones, now, 'Member', allowExistingFuture), expenseTombstones: normalizeLedgerTombstones(source.expenseTombstones, now, 'Expense', allowExistingFuture), nextMemberId: Math.max(1, Math.floor(Number(source.nextMemberId) || 1)), nextExpenseId: Math.max(1, Math.floor(Number(source.nextExpenseId) || 1)), revision: cleanLedgerTimestamp(source.revision, now, 'Ledger revision', allowExistingFuture), updatedAt: cleanLedgerTimestamp(source.updatedAt, now, 'Ledger update', allowExistingFuture), updatedBy: String(source.updatedBy || '').slice(0, 128) || null };
}
function ledgerItemVersion(item) { return Number(item && (item.updatedAt || item.createdAt) || 0); }
function pickNewerLedgerItem(first, second) {
  if (!first) return second ? cloneJson(second) : null; if (!second) return cloneJson(first);
  const firstVersion = ledgerItemVersion(first); const secondVersion = ledgerItemVersion(second);
  if (firstVersion !== secondVersion) return cloneJson(firstVersion > secondVersion ? first : second);
  return cloneJson(JSON.stringify(first) >= JSON.stringify(second) ? first : second);
}
function mergeTombstones(first, second) {
  const merged = {};
  [first || {}, second || {}].forEach(source => Object.keys(source).forEach((id) => {
    const incoming = source[id] || {}; const current = merged[id]; const incomingAt = Number(incoming.deletedAt || 0); const currentAt = Number(current && current.deletedAt || 0);
    if (!current || incomingAt > currentAt || (incomingAt === currentAt && JSON.stringify(incoming) > JSON.stringify(current))) merged[id] = cloneJson(incoming);
  }));
  return merged;
}
function mergeLedgerItems(incomingItems, currentItems, tombstones) {
  const byId = {}; const order = [];
  [currentItems || [], incomingItems || []].forEach(items => items.forEach((item) => { const key = String(item.id); if (!order.includes(key)) order.push(key); byId[key] = pickNewerLedgerItem(byId[key], item); }));
  return order.map(key => byId[key]).filter((item) => { const tombstone = tombstones[String(item.id)]; return !tombstone || Number(tombstone.deletedAt || 0) < ledgerItemVersion(item); });
}
function mergeLedgers(incoming, current) {
  incoming = incoming || {}; current = current || {};
  const memberTombstones = mergeTombstones(incoming.memberTombstones, current.memberTombstones); const expenseTombstones = mergeTombstones(incoming.expenseTombstones, current.expenseTombstones);
  const incomingNameAt = Number(incoming.nameUpdatedAt || 0); const currentNameAt = Number(current.nameUpdatedAt || 0);
  return { name: incomingNameAt > currentNameAt ? incoming.name : current.name || incoming.name || '', nameUpdatedAt: Math.max(incomingNameAt, currentNameAt), members: mergeLedgerItems(incoming.members, current.members, memberTombstones), expenses: mergeLedgerItems(incoming.expenses, current.expenses, expenseTombstones), memberTombstones, expenseTombstones, nextMemberId: Math.max(Number(incoming.nextMemberId || 1), Number(current.nextMemberId || 1)), nextExpenseId: Math.max(Number(incoming.nextExpenseId || 1), Number(current.nextExpenseId || 1)), revision: Math.max(Number(incoming.revision || 0), Number(current.revision || 0)), updatedAt: Math.max(Number(incoming.updatedAt || 0), Number(current.updatedAt || 0)), updatedBy: Number(incoming.updatedAt || 0) >= Number(current.updatedAt || 0) ? incoming.updatedBy || null : current.updatedBy || null };
}

function validLedgerUid(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 128; }
function membershipName(member) { return String(member && (member.display_name || member.name) || '').trim().slice(0, 60); }
function reconcileLedgerMemberships(ledger, memberships, now, actorUid) {
  const result = cloneJson(ledger || {});
  result.members = Array.isArray(result.members) ? result.members : [];
  result.memberTombstones = Object.assign({}, result.memberTombstones || {});
  (Array.isArray(memberships) ? memberships : []).forEach((membership, index) => {
    const uid = String(membership && membership.uid || '').trim(); const name = membershipName(membership);
    if (!validLedgerUid(uid) || !name) return;
    let member = result.members.find(item => item && item.uid === uid);
    if (!member) member = result.members.find(item => item && !item.uid && item.name === name);
    if (member) {
      const id = String(member.id); delete result.memberTombstones[id];
      if (member.uid !== uid || member.name !== name) {
        const stamp = Math.max(Number(now) || 0, ledgerItemVersion(member)) + 1;
        member.uid = uid; member.name = name; member.updatedAt = stamp; member.updatedBy = String(actorUid || uid);
      }
      return;
    }
    const stamp = Math.max(Number(now) || 0, Number(result.updatedAt || 0), Number(result.revision || 0)) + 1;
    result.members.push({ id: `member-${crypto.randomUUID()}`, uid, name, color: LEDGER_COLORS[index % LEDGER_COLORS.length], createdAt: stamp, updatedAt: stamp, updatedBy: String(actorUid || uid) });
  });
  result.nextMemberId = Math.max(Number(result.nextMemberId || 1), result.members.length + 1);
  return result;
}
function enforceTrustedLedgerMemberUids(ledger, currentLedger, memberships) {
  const trustedById = new Map(); const protectedById = new Map();
  const currentMembers = Array.isArray(currentLedger && currentLedger.members) ? currentLedger.members : [];
  const currentById = new Map(currentMembers.filter(member => member && member.id != null).map(member => [String(member.id), member]));
  currentMembers.forEach((member) => {
    if (!member || !validLedgerUid(member.uid)) return;
    trustedById.set(String(member.id), member.uid); protectedById.set(String(member.id), cloneJson(member));
  });
  (Array.isArray(memberships) ? memberships : []).forEach((membership) => {
    const uid = String(membership && membership.uid || '').trim(); const name = membershipName(membership);
    if (!validLedgerUid(uid)) return;
    const currentMember = currentMembers.find(member => member && (member.uid === uid || !member.uid && member.name === name));
    if (!currentMember) return;
    const id = String(currentMember.id); trustedById.set(id, uid);
    if (!protectedById.has(id)) protectedById.set(id, Object.assign({}, cloneJson(currentMember), { uid }));
  });
  const protectedTombstones = Object.assign({}, ledger && ledger.memberTombstones || {});
  protectedById.forEach((_, id) => { delete protectedTombstones[id]; });
  const seen = new Set();
  const members = (Array.isArray(ledger && ledger.members) ? ledger.members : []).map((member) => {
    const id = String(member.id); seen.add(id);
    if (protectedById.has(id)) return cloneJson(protectedById.get(id));
    const sanitized = Object.assign({}, member); delete sanitized.uid;
    if (trustedById.has(id)) sanitized.uid = trustedById.get(id);
    return sanitized;
  });
  protectedById.forEach((member, id) => { if (!seen.has(id)) members.push(cloneJson(member)); });
  return Object.assign({}, ledger, { members, memberTombstones: protectedTombstones });
}
function validateLedgerReferences(ledger) {
  const memberIds = new Set((ledger.members || []).map(member => String(member.id)));
  (ledger.expenses || []).forEach((expense) => {
    if (!memberIds.has(String(expense.payerId)) || (expense.splitIds || []).some(id => !memberIds.has(String(id)))) {
      throw Object.assign(new Error('An expense references a removed member.'), { code: 'INVALID_LEDGER' });
    }
  });
  return ledger;
}

async function persistTrustedLedgerMembers(initialRow, memberships, actorUid) {
  let row = initialRow;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const now = Date.now(); const state = Object.assign({}, row.state || {});
    const current = normalizeLedger(state.ledger || baseState(row.code, 'ledger', row.name).ledger, now, true);
    const reconciled = normalizeLedger(reconcileLedgerMemberships(current, memberships, now, actorUid), now, true);
    validateLedgerReferences(reconciled);
    if (JSON.stringify(reconciled) === JSON.stringify(current)) return row;
    const stamp = Math.max(now, Number(current.revision || 0), Number(current.updatedAt || 0)) + 1;
    reconciled.revision = stamp; reconciled.updatedAt = stamp; reconciled.updatedBy = actorUid;
    state.ledger = reconciled; state.name = reconciled.name || state.name;
    try { return await updateRoom(row, state, Number(row.revision || 0) + 1); }
    catch (error) {
      if (error.code !== 'REVISION_CONFLICT' || attempt === 3) throw error;
      row = await getRoom(row.id); if (!row || row.status !== 'active') throw Object.assign(new Error('Room not found or already closed.'), { code: 'ROOM_NOT_FOUND' });
    }
  }
  return row;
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
    const color = /^#[0-9a-f]{6}$/i.test(String(point.color || '')) ? String(point.color).toUpperCase() : '#3E6E8E';
    const normalized = { pointId, uid: String(ownerUid), name: String(ownerName), address, lat, lng, color };
    if (Number.isFinite(Number(point.updatedAt)) && Number(point.updatedAt) > 0) normalized.updatedAt = Math.floor(Number(point.updatedAt));
    return normalized;
  });
  const others = existing.filter(point => !point || point.uid !== String(ownerUid));
  return others.concat(owned);
}
function applyMeetupPointMutation(meetupSource, ownerUid, ownerName, membershipEpoch, requestedPoints, mutationAt, now = Date.now()) {
  validateMembershipEpoch(membershipEpoch, membershipEpoch);
  const timestamp = Math.floor(Number(mutationAt));
  if (!Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now + 5 * 60_000) throw domainError('INVALID_POINT', 'Starting point update time is invalid. Check the device clock and try again.');
  const meetup = meetupSource && typeof meetupSource === 'object' && !Array.isArray(meetupSource) ? cloneJson(meetupSource) : {};
  const people = Array.isArray(meetup.people) ? meetup.people : [];
  const pointVersions = normalizePointVersions(meetup.pointVersions);
  const key = membershipVersionKey(ownerUid, membershipEpoch);
  const currentPointVersion = Math.max(Number(pointVersions[key] || 0), people.filter(point => point && point.uid === String(ownerUid)).reduce((latest, point) => Math.max(latest, Math.floor(Number(point.updatedAt) || 0)), 0));
  if (timestamp <= currentPointVersion) return { applied: false, currentPointVersion, meetup: Object.assign({}, meetup, { people, pointVersions }) };
  const stamped = (Array.isArray(requestedPoints) ? requestedPoints : []).map(point => Object.assign({}, point, { updatedAt: timestamp }));
  const nextPeople = replaceOwnedMeetupPoints(people, ownerUid, ownerName, stamped);
  pointVersions[key] = timestamp;
  return { applied: true, currentPointVersion: timestamp, meetup: Object.assign({}, meetup, { people: nextPeople, pointVersions }) };
}
function applyMemberLeave(stateSource, member, now = Date.now()) {
  if (member && member.role === 'owner') throw domainError('OWNER_MUST_DISBAND', 'The room owner must disband the room instead of leaving it.');
  const uid = String(member && member.uid || '');
  const state = stateSource && typeof stateSource === 'object' && !Array.isArray(stateSource) ? cloneJson(stateSource) : {};
  const meetup = state.meetup && typeof state.meetup === 'object' && !Array.isArray(state.meetup) ? state.meetup : null;
  if (meetup) {
    meetup.people = (Array.isArray(meetup.people) ? meetup.people : []).filter(point => point && point.uid !== uid);
    meetup.pointVersions = normalizePointVersions(meetup.pointVersions);
    const key = membershipVersionKey(uid, member && member.membership_epoch);
    meetup.pointVersions[key] = Math.max(Math.floor(Number(meetup.pointVersions[key]) || 0) + 1, Math.floor(Number(now) || Date.now()));
    if (meetup.decision && typeof meetup.decision === 'object' && !Array.isArray(meetup.decision)) {
      meetup.decision.votes = (Array.isArray(meetup.decision.votes) ? meetup.decision.votes : []).filter(vote => vote && vote.uid !== uid);
    }
    state.meetup = meetup;
  }
  return state;
}
const DECISION_ACTIONS = new Set(['publishDecisionCandidates', 'setDecisionVote', 'confirmDecisionCandidate', 'reopenDecision']);
async function executeDecisionMutation(action, payload, user) {
  let lastConflict = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { row, member, members } = await requireMembership(payload, user, false, true);
    if (row.tool_type !== 'midpoint') throw domainError('WRONG_ROOM_TYPE', 'Shared place decisions are only available in meetup rooms.');
    const state = cloneJson(row.state || {}); const meetup = state.meetup && typeof state.meetup === 'object' && !Array.isArray(state.meetup) ? state.meetup : { people: [] };
    const current = normalizeDecisionState(meetup.decision, members);
    const next = applyDecisionMutation(action, current, payload, { uid: user.uid, isOwner: member.role === 'owner' }, Date.now(), members);
    state.meetup = Object.assign({}, meetup, { decision: next });
    try {
      const updated = await updateRoom(row, state, Number(row.revision || 0) + 1);
      return publicData(updated, member, members);
    } catch (error) {
      if (error.code !== 'REVISION_CONFLICT' || attempt === 4) throw error;
      lastConflict = error;
    }
  }
  throw lastConflict || domainError('REVISION_CONFLICT', 'The room changed elsewhere. Refresh and try again.');
}
async function executeLeave(payload, user) {
  let lastConflict = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const { row, member } = await requireMembership(payload, user, false, true);
    if (member.role === 'owner') throw domainError('OWNER_MUST_DISBAND', 'The room owner must disband the room instead of leaving it.');
    if (row.tool_type === 'midpoint') {
      const state = applyMemberLeave(row.state || {}, member, Date.now());
      try { await updateRoom(row, state, Number(row.revision || 0) + 1); }
      catch (error) {
        if (error.code !== 'REVISION_CONFLICT' || attempt === 4) throw error;
        lastConflict = error; continue;
      }
    }
    await supabaseRequest('PATCH', `/rest/v1/room_memberships?id=eq.${encodeURIComponent(member.id)}`, { active: false, left_at: nowIso(), membership_epoch: epoch() });
    return { left: true, docId: row.id };
  }
  throw lastConflict || domainError('REVISION_CONFLICT', 'The room changed elsewhere. Refresh and try again.');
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
    if (type === 'ledger') {
      const now = Date.now(); state.ledger = reconcileLedgerMemberships(state.ledger, [{ uid: user.uid, display_name: name, role: 'owner' }], now, user.uid);
      state.ledger.nameUpdatedAt = now; state.ledger.revision = now; state.ledger.updatedAt = now; state.ledger.updatedBy = user.uid;
    }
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
    const expectedType = String(payload.type || 'auto').trim();
    if (!['auto', 'midpoint', 'ledger'].includes(expectedType)) throw domainError('INVALID_ROOM_TYPE', 'Choose a meetup room, ledger room, or automatic room lookup.');
    const row = await getByCode(code);
    if (!row || row.status !== 'active') { noteJoinFailure(req, code); throw Object.assign(new Error('Room not found or already closed.'), { code: 'ROOM_NOT_FOUND' }); }
    if (expectedType !== 'auto' && row.tool_type !== expectedType) throw domainError('WRONG_ROOM_TYPE', `This is a ${row.tool_type === 'ledger' ? 'ledger' : 'meetup'} code and cannot be opened here.`);
    let activeMembers = await getMembers(row.id);
    if (activeMembers.some(existing => existing && existing.uid !== user.uid && existing.display_name === name)) throw domainError('DUPLICATE_NAME', `Someone in this room is already using “${name}”. Choose another name.`);
    let member = await getMembership(row.id, user.uid, true);
    if (!member) {
      const previous = await getMembership(row.id, user.uid, false);
      const rows = previous
        ? await supabaseRequest('PATCH', `/rest/v1/room_memberships?id=eq.${encodeURIComponent(previous.id)}`, { display_name: name, membership_epoch: epoch(), active: true, left_at: null })
        : await supabaseRequest('POST', '/rest/v1/room_memberships', { room_id: row.id, uid: user.uid, display_name: name, role: 'member', membership_epoch: epoch(), active: true });
      member = Array.isArray(rows) && rows[0];
    } else if (member.display_name !== name) {
      const rows = await supabaseRequest('PATCH', `/rest/v1/room_memberships?id=eq.${encodeURIComponent(member.id)}`, { display_name: name });
      member = Array.isArray(rows) && rows[0] || Object.assign({}, member, { display_name: name });
    }
    activeMembers = await getMembers(row.id);
    const currentRow = row.tool_type === 'ledger' ? await persistTrustedLedgerMembers(row, activeMembers, user.uid) : row;
    return publicData(currentRow, member, activeMembers);
  }
  if (action === 'listMyRooms') {
    const memberships = await supabaseRequest('GET', `/rest/v1/room_memberships?uid=eq.${encodeURIComponent(user.uid)}&active=eq.true&select=*`);
    const limit = Math.max(1, Math.min(Number(payload.limit) || 50, 50));
    const cursor = payload.cursor && typeof payload.cursor === 'object' ? payload.cursor : null;
    const cursorUpdatedAt = typeof (cursor && cursor.updatedAt) === 'string' ? cursor.updatedAt : '';
    const cursorDocId = typeof (cursor && cursor.docId) === 'string' ? cursor.docId : '';
    const entries = [];
    for (const membership of (Array.isArray(memberships) ? memberships : [])) {
      const row = await getRoom(membership.room_id);
      if (row && row.status === 'active') entries.push({ row, membership, updatedAt: String(row.updated_at || row.created_at || '') });
    }
    entries.sort((a, b) => {
      const time = b.updatedAt.localeCompare(a.updatedAt);
      return time || String(b.row.id).localeCompare(String(a.row.id));
    });
    const filtered = cursorUpdatedAt || cursorDocId ? entries.filter(entry => entry.updatedAt < cursorUpdatedAt || (entry.updatedAt === cursorUpdatedAt && String(entry.row.id) < cursorDocId)) : entries;
    const page = filtered.slice(0, limit);
    const rooms = [];
    for (const entry of page) rooms.push(publicData(entry.row, entry.membership, await getMembers(entry.row.id)));
    const last = page[page.length - 1];
    return { rooms, hasMore: filtered.length > limit, nextCursor: filtered.length > limit && last ? { updatedAt: last.updatedAt, docId: String(last.row.id) } : null };
  }
  if (DECISION_ACTIONS.has(action)) return executeDecisionMutation(action, payload, user);
  if (action === 'leave') return executeLeave(payload, user);
  const membershipContext = await requireMembership(payload, user, false, MUTATION_ACTIONS.has(action));
  const { row, member, members } = membershipContext;
  if (action === 'getRoom') return publicData(row, member, members);
  if ((action === 'setMeetupPoint' || action === 'syncMeetupPoints') && row.tool_type !== 'midpoint') throw Object.assign(new Error('Starting points are only available in meetup rooms.'), { code: 'WRONG_ROOM_TYPE' });
  if (action === 'disband') {
    if (member.role !== 'owner') throw Object.assign(new Error('Only the room owner can close this room.'), { code: 'OWNER_REQUIRED' });
    await supabaseRequest('PATCH', roomPath(row.id), { status: 'closed', closed_at: nowIso(), updated_at: nowIso() });
    return { closed: true, docId: row.id };
  }
  const state = Object.assign({}, row.state || {});
  if (action === 'setMeetupPoint') {
    const meetup = Object.assign({}, state.meetup || {}); const people = Array.isArray(meetup.people) ? meetup.people.slice() : [];
    const owned = people.filter(point => point && point.uid === user.uid).map(point => Object.assign({}, point));
    let requested = owned;
    if (payload.person == null) requested = [];
    else {
      const point = Object.assign({}, payload.person); const pointId = String(point.pointId || 'legacy').trim(); point.pointId = pointId;
      const existingIndex = requested.findIndex(item => String(item.pointId || 'legacy') === pointId);
      if (existingIndex >= 0) requested[existingIndex] = point; else requested.push(point);
    }
    const result = applyMeetupPointMutation(meetup, user.uid, member.display_name, payload.membershipEpoch, requested, payload.mutationAt);
    if (!result.applied) return Object.assign(publicData(row, member, members), { applied: false, currentPointVersion: result.currentPointVersion });
    state.meetup = result.meetup;
  } else if (action === 'syncMeetupPoints') {
    const meetup = Object.assign({}, state.meetup || {});
    const result = applyMeetupPointMutation(meetup, user.uid, member.display_name, payload.membershipEpoch, payload.points, payload.mutationAt);
    if (!result.applied) return Object.assign(publicData(row, member, members), { applied: false, currentPointVersion: result.currentPointVersion });
    state.meetup = result.meetup;
  } else if (action === 'syncLedger') {
    if (row.tool_type !== 'ledger') throw Object.assign(new Error('Shared ledgers are only available in ledger rooms.'), { code: 'WRONG_ROOM_TYPE' });
    const now = Date.now(); const incoming = normalizeLedger(payload.ledger, now, false);
    const stored = normalizeLedger(state.ledger || baseState(row.code, 'ledger', row.name).ledger, now, true);
    const current = normalizeLedger(reconcileLedgerMemberships(stored, members, now, user.uid), now, true);
    const mergedUntrusted = mergeLedgers(incoming, current);
    const protectedLedger = enforceTrustedLedgerMemberUids(mergedUntrusted, current, members);
    const merged = normalizeLedger(reconcileLedgerMemberships(protectedLedger, members, now, user.uid), now, true);
    validateLedgerReferences(merged);
    const stamp = Math.max(now, Number(current.revision || 0), Number(current.updatedAt || 0)) + 1;
    merged.updatedBy = user.uid; merged.updatedAt = stamp; merged.revision = stamp; state.ledger = merged; state.name = merged.name || state.name;
  } else throw Object.assign(new Error('Unsupported room action.'), { code: 'ACTION_NOT_ALLOWED' });
  const updated = await updateRoom(row, state, Number(row.revision || 0) + 1);
  if (action === 'syncMeetupPoints' || action === 'setMeetupPoint') return Object.assign(publicData(updated, member, members), { applied: true, currentPointVersion: meetupPointVersion(updated.state && updated.state.meetup, user.uid, member.membership_epoch) });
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
    const status = error.code === 'ROOMS_NOT_CONFIGURED' ? 503 : error.code === 'AUTH_REQUIRED' || error.code === 'AUTH_EXPIRED' ? 401 : error.code === 'ROOM_STORAGE_ERROR' ? 502 : error.code === 'RATE_LIMITED' ? 429 : ['REVISION_CONFLICT', 'MEMBERSHIP_EPOCH_MISMATCH', 'DUPLICATE_NAME', 'DECISION_CONFIRMED', 'OWNER_MUST_DISBAND'].includes(error.code) ? 409 : error.code === 'ROOM_NOT_FOUND' || error.code === 'NOT_A_MEMBER' ? 404 : error.code === 'OWNER_REQUIRED' ? 403 : 400;
    return fail(res, status, error.code || 'ROOM_SERVICE_ERROR', error.message || 'Room service is unavailable.');
  }
}

module.exports = handler;
module.exports._test = { execute, authenticate, baseState, publicData, validateMembershipEpoch, replaceOwnedMeetupPoints, applyMeetupPointMutation, applyMemberLeave, normalizeDecisionCandidate, normalizeDecisionCandidates, normalizeDecisionState, applyDecisionMutation, normalizeLedger, mergeLedgers, reconcileLedgerMemberships, enforceTrustedLedgerMemberUids, validateLedgerReferences };
