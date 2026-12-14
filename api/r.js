// GET /r/CODE  (vercel.json rewrites /r/:code to /api/r?code=:code)
// -> 200 text/html: index.html with room-specific preview tags (title, og:*, twitter:*)
//    so chat apps show "<room> · OurStop" and the host's first name + headcount.
//    Unknown or invalid code, Supabase down or slow: the plain index.html.
//    index.html itself unreachable: 302 to /#/r/CODE (the app still opens the room).
//
// Only the room name, the first person's first name and the headcount leave this
// function. Starting points, stations, origins and Venmo handles are never read.

// Must match js/config.js (the browser config is a plain script, so it can't be imported here).
// The anon key is public by design: access is governed by the policies in supabase/schema.sql.
const SUPABASE_URL = 'https://dgsyrzbdwqtmhisdoiyf.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImRnc3lyemJkd3F0bWhpc2RvaXlmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDE0MzUsImV4cCI6MjEwNDM3NzQzNX0.VtKvZtA7p8uLx14cxDEvOod32_IQ-OO-YxrZiT2VZaU';

const ROOM_TIMEOUT_MS = 2500;        // the preview waits this long for the room, then falls back
const INDEX_TIMEOUT_MS = 4000;       // index.html is served by this same deployment
const DEFAULT_HOST = 'pintu-nyc.vercel.app';
const CODE_RE = /^[A-Z0-9]{6,10}$/;
const HOST_RE = /^[a-z0-9.-]+(:\d+)?$/i;

// Uppercased code, or '' when it is not a room code.
function validCode(code) {
  const c = String(code || '').toUpperCase();
  return CODE_RE.test(c) ? c : '';
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Preview facts for a room: {name, host (first word of the first person's name), count}.
// room_preview returns this shape directly; summarize() builds it from get_room's {room, people}.
function summarize(room, people) {
  const first = people && people[0] ? String(people[0].name || '').trim().split(/\s+/)[0] : '';
  return { name: (room && room.name) || '', host: first, count: (people || []).length };
}

// Public preview text from {name, host, count}.
function previewFrom(s) {
  const roomName = String((s && s.name) || '').trim().slice(0, 80) || 'Meetup';
  const first = String((s && s.host) || '').trim().split(/\s+/)[0].slice(0, 30);
  const n = Number(s && s.count) || 0;
  const host = first ? first + ' wants to find a fair place to meet.' : 'Find a fair place to meet.';
  const who = n === 0 ? 'Nobody has joined yet' : n === 1 ? '1 friend is in' : n + ' friends are in';
  return {
    title: roomName + ' · OurStop',
    description: host + ' ' + who + ' — add where you\'re coming from. 20 seconds, no sign-up.',
  };
}

// Public preview text for a room. people: the room's people in join order.
function previewText(room, people) {
  return previewFrom(summarize(room, people));
}

// Sets one <meta property|name="key" content="..."> in html. Values are escaped here.
function setMeta(html, key, value) {
  const re = new RegExp('(<meta\\s+(?:property|name)="' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"\\s+content=")[^"]*(")');
  return html.replace(re, (m, a, b) => a + esc(value) + b);
}

// Returns html with the preview tags replaced. meta: {title, description, url}, all plain text.
function buildMeta(html, meta) {
  let out = html.replace(/<title>[^<]*<\/title>/, () => '<title>' + esc(meta.title) + '</title>');
  out = setMeta(out, 'og:title', meta.title);
  out = setMeta(out, 'og:description', meta.description);
  out = setMeta(out, 'og:url', meta.url);
  out = setMeta(out, 'twitter:title', meta.title);
  out = setMeta(out, 'twitter:description', meta.description);
  return out;
}

// Relative asset URLs (css/app.css, js/app.js) must resolve from the site root, not from /r/CODE.
// The CSP has base-uri 'none', so a <base> tag is blocked: rewrite src/href to root-relative instead.
// Room pages are private, so they also ask search engines not to index them.
function rootRelative(html) {
  return html.replace(/\b(src|href)="(?![a-z][a-z0-9+.-]*:|\/|#)([^"]+)"/gi, '$1="/$2"');
}
function withHead(html) {
  let out = rootRelative(html);
  if (!/<meta\s+name="robots"/i.test(out)) out = out.replace(/<head>/i, '<head>\n<meta name="robots" content="noindex, nofollow">');
  return out;
}

async function timedFetch(url, init, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function loadIndex(host) {
  const res = await timedFetch('https://' + host + '/index.html', {}, INDEX_TIMEOUT_MS);
  if (!res.ok) throw new Error('index ' + res.status);
  return await res.text();
}

// POST to one of the public RPCs. Returns the fetch response (the caller checks the status).
function postRpc(name, code) {
  return timedFetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_code: code }),
  }, ROOM_TIMEOUT_MS);
}

// The room's {name, host, count} for the preview, or null when there is no such room.
// Uses room_preview (migration 005: no people details leave the database). Before 005 is
// applied the RPC is missing (404), so fall back to get_room, which is what this did before.
async function loadPreview(code) {
  const res = await postRpc('room_preview', code);
  if (res.status === 404) {
    const legacy = await postRpc('get_room', code);
    if (!legacy.ok) throw new Error('supabase ' + legacy.status);
    const d = await legacy.json();
    return d && d.room ? summarize(d.room, d.people) : null;
  }
  if (!res.ok) throw new Error('supabase ' + res.status);
  const s = await res.json();
  return s && typeof s === 'object' ? s : null;
}

module.exports = async (req, res) => {
  const code = validCode(req.query && req.query.code);
  const host = HOST_RE.test(String(req.headers.host || '')) ? String(req.headers.host) : DEFAULT_HOST;

  let html;
  try {
    html = await loadIndex(host);
  } catch (err) {
    res.setHeader('Location', code ? '/#/r/' + code : '/');
    res.statusCode = 302;
    return res.end();
  }

  if (code) {
    try {
      const s = await loadPreview(code);
      if (s) {
        const p = previewFrom(s);
        html = buildMeta(html, { title: p.title, description: p.description, url: 'https://' + host + '/r/' + code });
      }
    } catch (err) {
      // Room missing, Supabase down or slow: the plain index is still the right page.
    }
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=15, stale-while-revalidate=30');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.statusCode = 200;
  return res.send(withHead(html));
};

// Inverse of esc, for reading tags back in tests.
function unescape(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

module.exports.helpers = { validCode, esc, unescape, summarize, previewFrom, previewText, setMeta, buildMeta, withHead };
