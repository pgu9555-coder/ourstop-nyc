/* Build the static Midlane preview as a self-contained Cloudflare Worker. */
const fs = require('fs');
const path = require('path');
const { loadSiteAssets } = require('./site-assets.cjs');
require('./verify-supabase-vendor.cjs');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const serverDir = path.join(dist, 'server');
const hostingDir = path.join(dist, '.openai');

const files = loadSiteAssets(root);

const worker = `const FILES = ${JSON.stringify(files)};

function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{...securityHeaders,'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});}
function seconds(value){const match=String(value||'').match(/^([0-9.]+)s$/);return match?Math.max(1,Math.round(Number(match[1])/60)):null;}
function waypoint(point){return {location:{latLng:{latitude:Number(point.lat),longitude:Number(point.lng)}}};}
function validPoint(point){return point&&Number.isFinite(Number(point.lat))&&Number.isFinite(Number(point.lng))&&Math.abs(Number(point.lat))<=90&&Math.abs(Number(point.lng))<=180;}
const NYC_METRO_BOUNDS = {minLat:40.15,maxLat:41.45,minLng:-74.6,maxLng:-72.65};
const MAX_ROUTE_BODY_BYTES = 32 * 1024;
const MAX_ORIGINS = 8;
const MAX_CANDIDATES = 4;
function validNYCPoint(point){
  if(!validPoint(point))return false;
  const lat=Number(point.lat),lng=Number(point.lng);
  return lat>=NYC_METRO_BOUNDS.minLat&&lat<=NYC_METRO_BOUNDS.maxLat&&lng>=NYC_METRO_BOUNDS.minLng&&lng<=NYC_METRO_BOUNDS.maxLng;
}
function taxiEstimate(distanceMiles,durationMinutes){const metered=5.25+distanceMiles*3.5+durationMinutes*.32;return {low:Math.max(8,Math.round(metered*.9)),high:Math.max(12,Math.round(metered*1.35+4))};}
async function googleRoute(key,origin,destination,mode){
  const body={origin:waypoint(origin),destination:waypoint(destination),travelMode:mode,units:'IMPERIAL'};
  if(mode==='DRIVE')body.routingPreference='TRAFFIC_AWARE';
  if(mode==='TRANSIT')body.transitPreferences={allowedTravelModes:['SUBWAY']};
  const response=await fetch('https://routes.googleapis.com/directions/v2:computeRoutes',{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':key,'x-goog-fieldmask':'routes.duration,routes.distanceMeters,routes.legs.steps.transitDetails'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw new Error((data.error&&data.error.message)||'Google Routes request failed.');
  const route=data.routes&&data.routes[0];if(!route)return null;
  const minutes=seconds(route.duration),miles=Math.round((Number(route.distanceMeters||0)/1609.344)*10)/10;
  if(mode==='DRIVE')return {minutes,distanceMiles:miles,estimate:taxiEstimate(miles,minutes||0)};
  const steps=((route.legs&&route.legs[0]&&route.legs[0].steps)||[]).filter(step=>step.transitDetails);
  const lines=steps.map(step=>step.transitDetails&&step.transitDetails.transitLine&&step.transitDetails.transitLine.nameShort).filter(Boolean);
  return {minutes,distanceMiles:miles,transfers:Math.max(0,steps.length-1),lines:[...new Set(lines)].slice(0,5)};
}
async function compareRoutes(request,env){
  if(!env||!env.GOOGLE_MAPS_API_KEY)return json({code:'ROUTES_NOT_CONFIGURED',message:'Live taxi and subway routing has not been connected yet.'},503);
  const declaredLength=Number(request.headers.get('content-length')||0);
  if(Number.isFinite(declaredLength)&&declaredLength>MAX_ROUTE_BODY_BYTES)return json({code:'ROUTE_REQUEST_TOO_LARGE',message:'Route request is too large.'},413);
  let raw;try{raw=await request.text();}catch(_){return json({message:'Invalid route request.'},400);}
  if(new TextEncoder().encode(raw).byteLength>MAX_ROUTE_BODY_BYTES)return json({code:'ROUTE_REQUEST_TOO_LARGE',message:'Route request is too large.'},413);
  let body;try{body=JSON.parse(raw);}catch(_){return json({message:'Invalid route request.'},400);}
  const origins=Array.isArray(body.origins)?body.origins:[],candidates=Array.isArray(body.candidates)?body.candidates:[];
  if(origins.length<2||origins.length>MAX_ORIGINS||candidates.length<1||candidates.length>MAX_CANDIDATES)return json({code:'ROUTE_LIMIT_EXCEEDED',message:'Use 2-'+MAX_ORIGINS+' starting points and 1-'+MAX_CANDIDATES+' meeting options.'},400);
  if(!origins.every(validNYCPoint)||!candidates.every(validNYCPoint))return json({code:'ROUTE_OUTSIDE_NYC_METRO',message:'All starting points and meeting options must be within the New York metropolitan area.'},400);
  try{
    const results=[];
    for(const candidate of candidates){const taxi=[],subway=[];for(const origin of origins){const pair=await Promise.all([googleRoute(env.GOOGLE_MAPS_API_KEY,origin,candidate,'DRIVE'),googleRoute(env.GOOGLE_MAPS_API_KEY,origin,candidate,'TRANSIT')]);taxi.push(pair[0]);subway.push(pair[1]);}results.push({id:candidate.id||'',taxi,subway});}
    return json({provider:'Google Routes',generatedAt:new Date().toISOString(),candidates:results});
  }catch(error){return json({code:'ROUTES_UPSTREAM_FAILED',message:error.message||'Live routing is temporarily unavailable.'},502);}
}

const securityHeaders = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(self)',
  'content-security-policy': "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' 'unsafe-inline' https://unpkg.com; style-src 'self' 'unsafe-inline' https://unpkg.com https://fonts.googleapis.com; connect-src 'self' https://geosearch.planninglabs.nyc https://overpass-api.de https://*.supabase.co wss://*.supabase.co; img-src 'self' data: https://unpkg.com https://*.tile.openstreetmap.org; font-src 'self' data: https://fonts.gstatic.com;",
};

export default {
  async fetch(request, env) {
    const method = request.method.toUpperCase();
    const pathname = new URL(request.url).pathname;
    if(method==='POST'&&pathname==='/api/routes/compare')return compareRoutes(request,env);
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method not allowed', {
        status: 405,
        headers: { ...securityHeaders, allow: 'GET, HEAD' },
      });
    }

    const asset = FILES[pathname];
    if (!asset) {
      return new Response('Not found', { status: 404, headers: securityHeaders });
    }

    return new Response(method === 'HEAD' ? null : asset.body, {
      status: 200,
      headers: {
        ...securityHeaders,
        'content-type': asset.type,
        'cache-control': asset.cache,
      },
    });
  },
};
`;

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(serverDir, { recursive: true });
fs.mkdirSync(hostingDir, { recursive: true });
fs.writeFileSync(path.join(serverDir, 'index.js'), worker, 'utf8');
fs.copyFileSync(path.join(root, '.openai', 'hosting.json'), path.join(hostingDir, 'hosting.json'));
console.log('Built Midlane NYC Sites bundle in dist/.');
