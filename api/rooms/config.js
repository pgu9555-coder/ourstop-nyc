'use strict';

module.exports = function config(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('access-control-allow-origin', process.env.ALLOWED_ORIGIN || '*');
  if (req.method !== 'GET') { res.statusCode = 405; return res.end(JSON.stringify({ code: 'METHOD_NOT_ALLOWED' })); }
  const url = String(process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
  if (!url || !publishableKey) { res.statusCode = 503; return res.end(JSON.stringify({ code: 'ROOMS_NOT_CONFIGURED', message: 'Supabase is not configured.' })); }
  res.statusCode = 200; return res.end(JSON.stringify({ url, publishableKey }));
};
