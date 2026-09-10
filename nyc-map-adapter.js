/* NYC-only prototype map boundary. Substitute production providers here, not in UI code. */
(function(global){'use strict';
  var CONFIG={autocomplete:'https://geosearch.planninglabs.nyc/v2/autocomplete',search:'https://geosearch.planninglabs.nyc/v2/search',tileUrl:'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',nearby:'/api/places/nearby',locationTimeoutMs:12000};
  function asPoint(feature){var c=(feature.geometry&&feature.geometry.coordinates)||[],p=feature.properties||{};return {lat:+c[1],lng:+c[0],label:p.label||p.name||'',detail:p.borough||p.locality||'New York City'};}
  async function getJson(url,signal){var r=await fetch(url,{headers:{Accept:'application/json'},signal:signal});if(!r.ok)throw Error('NYC address service is unavailable.');return r.json();}
  async function autocomplete(text,options){options=options||{};if(!text||text.trim().length<2)return [];try{var data=await getJson(CONFIG.autocomplete+'?text='+encodeURIComponent(text)+'&size=6',options.signal);return (data.features||[]).map(asPoint).filter(function(p){return isFinite(p.lat)&&isFinite(p.lng);});}catch(e){if(e.name==='AbortError')return [];return [];}}
  async function geocode(text,options){options=options||{};try{var data=await getJson(CONFIG.search+'?text='+encodeURIComponent(text)+'&size=1',options.signal);var point=asPoint((data.features||[])[0]||{});return isFinite(point.lat)&&isFinite(point.lng)?point:null;}catch(e){return null;}}
  function locate(){return new Promise(function(resolve,reject){if(!navigator.geolocation)return reject(Error('This browser does not support location.'));navigator.geolocation.getCurrentPosition(function(p){resolve({lat:p.coords.latitude,lng:p.coords.longitude});},function(){reject(Error('Location access was not granted.'));},{enableHighAccuracy:true,timeout:10000,maximumAge:300000});});}
  /* GeoSearch is forward-only. Do not pass coordinates back through forward search. */
  async function reverse(lat,lng){return 'NYC point near '+lat.toFixed(5)+', '+lng.toFixed(5);}
  function midpoint(points){return {lat:points.reduce(function(s,p){return s+p.lat;},0)/points.length,lng:points.reduce(function(s,p){return s+p.lng;},0)/points.length};}
  function createMap(id,center){var map=L.map(id,{scrollWheelZoom:false}).setView([center.lat,center.lng],12);L.tileLayer(CONFIG.tileUrl,{maxZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'}).addTo(map);return map;}
  function addPoints(map,points,center){var b=[];points.forEach(function(p,i){L.marker([p.lat,p.lng]).addTo(map).bindPopup('Starting point '+String.fromCharCode(65+i));b.push([p.lat,p.lng]);});L.circleMarker([center.lat,center.lng],{radius:10,color:'#0f3d36',fillColor:'#b8842a',fillOpacity:1,weight:3}).addTo(map).bindPopup('Fair midpoint');b.push([center.lat,center.lng]);map.fitBounds(b,{padding:[28,28]});}
  function miles(a,b,c,d){var r=3958.8,x=(c-a)*Math.PI/180,y=(d-b)*Math.PI/180,h=Math.sin(x/2)**2+Math.cos(a*Math.PI/180)*Math.cos(c*Math.PI/180)*Math.sin(y/2)**2;return 2*r*Math.asin(Math.sqrt(h));}
  function clean(value,max){return String(value==null?'':value).replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max||240);}
  function safeHttpUrl(value){try{var url=new URL(clean(value,1024));return url.protocol==='https:'||url.protocol==='http:'?url.href:'';}catch(e){return '';}}
  function mapUrl(lat,lng){return 'https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(lat+','+lng);}
  function normalizeNearbyElement(e,originLat,originLng){
    var p=e.center||e,tags=e.tags||{},lat=Number(p.lat),rawLng=p.lng!=null?p.lng:p.lon,lng=Number(rawLng);
    var name=clean(e.name||tags.name,160);if(!name||!isFinite(lat)||!isFinite(lng))return null;
    var category=clean(e.category||e.placeType||tags.amenity||tags.shop||tags.tourism||tags.leisure,80)||'place';
    var address=clean(e.address||tags.address||tags['addr:full']||[tags['addr:housenumber'],tags['addr:street'],tags['addr:city']].filter(Boolean).join(' '),300)||'New York City';
    var distanceMiles=miles(Number(originLat),Number(originLng),lat,lng),rating=Number(e.rating!=null?e.rating:tags.rating);
    if(!isFinite(rating)||rating<0||rating>5)rating=null;
    return {
      id:clean(e.id,100)||'nyc-'+lat.toFixed(6)+'-'+lng.toFixed(6)+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-').slice(0,32),
      name:name,address:address,category:category,type:category,lat:lat,lng:lng,
      distance:distanceMiles.toFixed(1),distanceMeters:Math.round(distanceMiles*1609.344),
      phone:clean(e.phone||tags.phone||tags['contact:phone'],80),rating:rating,
      price:clean(e.price||tags.price||tags.fee,40),website:safeHttpUrl(e.website||tags.website||tags['contact:website']),
      openingHours:clean(e.openingHours||tags.opening_hours,160),cuisine:clean(e.cuisine||tags.cuisine,120),
      mapsUrl:mapUrl(lat,lng)
    };
  }
  var NEARBY_CATEGORIES={all:true,food:true,coffee:true,shopping:true,things:true};
  async function nearby(lat,lng,category){if(!isFinite(Number(lat))||!isFinite(Number(lng)))return [];var selected=String(category||'all').trim().toLowerCase();if(!NEARBY_CATEGORIES[selected])selected='all';var controller=new AbortController(),timer=setTimeout(function(){controller.abort();},12000);try{var r=await fetch(CONFIG.nearby,{method:'POST',headers:{'content-type':'application/json',Accept:'application/json'},body:JSON.stringify({lat:Number(lat),lng:Number(lng),radius:1400,category:selected}),signal:controller.signal});if(!r.ok)throw Error('Nearby places are temporarily unavailable.');var d=await r.json(),seenIds={},seenPlaces={},places=(d.elements||[]).map(function(e){return normalizeNearbyElement(e,Number(lat),Number(lng));}).filter(Boolean).sort(function(a,b){return a.distanceMeters-b.distanceMeters;}).filter(function(p){var key=p.name.toLowerCase().replace(/\s+/g,' ')+'|'+p.lat.toFixed(4)+'|'+p.lng.toFixed(4);if(seenIds[p.id]||seenPlaces[key])return false;seenIds[p.id]=true;seenPlaces[key]=true;return true;}).slice(0,18);places.category=d.category||selected;places.group=d.group||selected;return places;}catch(e){if(e.name==='AbortError')throw Error('Nearby places timed out.');throw e;}finally{clearTimeout(timer);}}
  global.MidlaneNYCMap={CONFIG:CONFIG,autocomplete:autocomplete,geocode:geocode,locate:locate,reverse:reverse,midpoint:midpoint,createMap:createMap,addPoints:addPoints,nearby:nearby};
})(window);
