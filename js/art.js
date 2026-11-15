// Drawn pictures for place cards that have no photo: one per food group and
// one per Night out type, in the same line style as the app's icons. Each is
// drawn on a 64x64 grid in currentColor; `.soft` shapes get a light fill.
(function (root) {
  'use strict';

  var ART = {
    // ---- food groups (leaf ids from PintuPlaces.groupOf)
    pizza: '<path class="soft" d="M13 16 Q32 7 51 16 L32 57 Z"/><path d="M13 16 Q32 7 51 16 L32 57 Z"/>' +
      '<path d="M16 22 Q32 14 48 22"/><circle cx="27" cy="28" r="3.2"/><circle cx="38" cy="30" r="3.2"/><circle cx="31" cy="40" r="2.8"/>',
    american: '<path class="soft" d="M12 31 a20 15 0 0 1 40 0 Z"/><path d="M12 31 a20 15 0 0 1 40 0 Z"/>' +
      '<path d="M24 22l2-1M32 19h2M39 23l2 1"/><path d="M10 36 q4 -3 8 0 t8 0 t8 0 t8 0 t8 0"/>' +
      '<rect x="11" y="39" width="42" height="7" rx="3.5"/><path d="M12 49 h40 v1 a5 5 0 0 1 -5 5 H17 a5 5 0 0 1 -5 -5 z"/>',
    latin: '<path class="soft" d="M8 46 A24 24 0 0 1 56 46 Z"/><path d="M8 46 A24 24 0 0 1 56 46 Z"/>' +
      '<path d="M13 40 q3 -5 6 -2 q2 -6 6 -3 q3 -5 7 -1 q4 -4 7 1 q4 -3 6 3 q4 -2 6 3"/>' +
      '<circle cx="24" cy="32" r="2"/><circle cx="34" cy="29" r="2"/><circle cx="43" cy="34" r="2"/>',
    japanese: '<path class="soft" d="M13 40 q0 -6 19 -6 q19 0 19 6 v5 q0 5 -19 5 q-19 0 -19 -5 z"/>' +
      '<path d="M13 40 q0 -6 19 -6 q19 0 19 6 v5 q0 5 -19 5 q-19 0 -19 -5 z"/>' +
      '<path d="M10 35 q5 -12 22 -12 q16 0 23 9 q-7 5 -23 5 q-15 0 -22 -2 z"/>' +
      '<path d="M22 27 l-3 6M31 25 l-3 8M40 26 l-3 7"/><path d="M28 30 v12 h8 v-12"/>',
    chinese: '<path class="soft" d="M15 27 H49 L44 55 H20 Z"/><path d="M15 27 H49 L44 55 H20 Z"/>' +
      '<path d="M15 27 L21 18 H43 L49 27"/><path d="M26 18 L23 27M38 18 L41 27"/><path d="M25 18 q7 -11 14 0"/>' +
      '<path d="M27 38 h10"/>',
    korean: '<path class="soft" d="M9 33 h46 a23 20 0 0 1 -46 0 z"/><path d="M9 33 h46 a23 20 0 0 1 -46 0 z"/>' +
      '<path d="M20 52 h24"/><circle cx="32" cy="26" r="7"/><circle cx="32" cy="26" r="2.6"/>' +
      '<path d="M14 31 q3 -6 9 -5M50 31 q-3 -6 -9 -5M20 29 l3 -7M44 29 l-3 -7"/>',
    sea: '<path class="soft" d="M9 35 h46 a23 18 0 0 1 -46 0 z"/><path d="M9 35 h46 a23 18 0 0 1 -46 0 z"/>' +
      '<path d="M18 35 q2 -6 6 -3 t6 -3 t6 3 t6 -3"/><path d="M34 31 L52 7M39 32 L57 11"/>' +
      '<path d="M18 22 q-2 -3 0 -6 t0 -6M25 20 q-2 -3 0 -6 t0 -6"/>',
    asianfusion: '<path class="soft" d="M10 34 h44 a22 18 0 0 1 -44 0 z"/><path d="M10 34 h44 a22 18 0 0 1 -44 0 z"/>' +
      '<path d="M15 34 q3 -10 9 -8 q4 -7 9 -3 q6 -6 10 1 q6 0 6 10"/><path d="M8 20 L46 30M10 15 L48 26"/>' +
      '<path d="M22 52 h20"/>',
    mideast: '<g transform="rotate(-40 32 32)"><path d="M4 32 H60"/>' +
      '<rect class="soft" x="12" y="26" width="9" height="12" rx="2"/><rect x="12" y="26" width="9" height="12" rx="2"/>' +
      '<circle cx="27" cy="32" r="5"/><rect class="soft" x="34" y="26" width="9" height="12" rx="2"/>' +
      '<rect x="34" y="26" width="9" height="12" rx="2"/><path d="M47 27 l5 5 -5 5 z"/></g>',
    indian: '<path class="soft" d="M13 30 h38 v3 q0 20 -19 20 q-19 0 -19 -20 z"/><path d="M13 30 h38 v3 q0 20 -19 20 q-19 0 -19 -20 z"/>' +
      '<path d="M10 30 h44"/><path d="M14 38 h-4 a3 3 0 0 0 0 6 h5M50 38 h4 a3 3 0 0 1 0 6 h-5"/>' +
      '<path d="M24 24 q-2 -3 0 -6 t0 -6M32 24 q-2 -3 0 -6 t0 -6M40 24 q-2 -3 0 -6 t0 -6"/>',
    european: '<path class="soft" d="M14 12 h16 q0 18 -8 18 q-8 0 -8 -18 z"/><path d="M14 12 h16 q0 18 -8 18 q-8 0 -8 -18 z"/>' +
      '<path d="M15 20 h14"/><path d="M22 30 v18M15 48 h14"/>' +
      '<g transform="rotate(-55 44 36)"><rect class="soft" x="26" y="31" width="36" height="10" rx="5"/>' +
      '<rect x="26" y="31" width="36" height="10" rx="5"/><path d="M34 33 l3 6M42 33 l3 6M50 33 l3 6"/></g>',
    seafood: '<path class="soft" d="M8 32 q14 -17 34 0 q-20 17 -34 0 z"/><path d="M8 32 q14 -17 34 0 q-20 17 -34 0 z"/>' +
      '<path d="M42 32 l13 -10 v20 z"/><circle cx="17" cy="30" r="1.6"/><path d="M24 25 q4 7 0 14"/>' +
      '<circle cx="48" cy="14" r="2"/><circle cx="54" cy="8" r="1.4"/>',
    healthy: '<path class="soft" d="M9 35 h46 a23 18 0 0 1 -46 0 z"/><path d="M9 35 h46 a23 18 0 0 1 -46 0 z"/>' +
      '<path d="M16 35 q-2 -14 12 -16 q0 12 -12 16z"/><path d="M30 35 q2 -16 16 -14 q-4 13 -16 14z"/>' +
      '<path d="M22 31 l4 -6M37 30 l5 -5"/><circle cx="46" cy="31" r="3.5"/>',
    cafe: '<path class="soft" d="M15 26 h28 v14 a12 12 0 0 1 -12 12 h-4 a12 12 0 0 1 -12 -12 z"/>' +
      '<path d="M15 26 h28 v14 a12 12 0 0 1 -12 12 h-4 a12 12 0 0 1 -12 -12 z"/>' +
      '<path d="M43 30 h4 a5 5 0 0 1 0 10 h-4"/><path d="M9 57 h40"/>' +
      '<path d="M22 20 q-2 -3 0 -6 t0 -6M29 20 q-2 -3 0 -6 t0 -6M36 20 q-2 -3 0 -6 t0 -6"/>',
    dessert: '<path class="soft" d="M22 33 L32 59 L42 33 Z"/><path d="M22 33 L32 59 L42 33 Z"/>' +
      '<path d="M25 41 l12 8M28 49 l7 -12M24 37 l16 0"/>' +
      '<path d="M19 33 a13 13 0 0 1 26 0 q-2 4 -5 1 q-3 5 -7 0 q-4 4 -7 0 q-4 3 -7 -1 z"/>' +
      '<circle cx="32" cy="14" r="3"/><path d="M33 11 q2 -4 6 -5"/>',
    other: '<circle class="soft" cx="34" cy="33" r="17"/><circle cx="34" cy="33" r="17"/><circle cx="34" cy="33" r="10"/>' +
      '<path d="M10 12 v12 a3 3 0 0 0 6 0 v-12M13 12 v42"/><path d="M58 12 q-6 4 -6 16 h6 v26"/>',

    // ---- Night out (sub-groups and specific types)
    bar: '<path class="soft" d="M13 14 H51 L32 35 Z"/><path d="M13 14 H51 L32 35 Z"/>' +
      '<path d="M32 35 V53M22 53 H42"/><path d="M19 20 H45"/><circle cx="37" cy="23" r="3"/><path d="M39 21 L49 8"/>',
    karaoke: '<circle class="soft" cx="40" cy="20" r="10"/><circle cx="40" cy="20" r="10"/>' +
      '<path d="M33 27 L14 50 a3 3 0 0 0 4 4 L41 33"/><path d="M34 14 l12 12M40 10 v20M30 20 h20"/>' +
      '<path d="M10 22 v-10 l8 -2 v10"/><circle cx="8" cy="22" r="2.4"/><circle cx="16" cy="20" r="2.4"/>',
    bowling: '<circle class="soft" cx="41" cy="41" r="14"/><circle cx="41" cy="41" r="14"/>' +
      '<circle cx="37" cy="35" r="1.8"/><circle cx="44" cy="34" r="1.8"/><circle cx="40" cy="41" r="1.8"/>' +
      '<path d="M18 8 q-4 0 -4 6 q0 4 2 7 q-5 8 -5 18 q0 10 3 16 h8 q3 -6 3 -16 q0 -10 -5 -18 q2 -3 2 -7 q0 -6 -4 -6 z"/>' +
      '<path d="M14.5 24 h7"/>',
    billiards: '<circle class="soft" cx="32" cy="32" r="20"/><circle cx="32" cy="32" r="20"/>' +
      '<circle cx="32" cy="32" r="9"/><circle cx="32" cy="29" r="2.4"/><circle cx="32" cy="35" r="2.8"/>',
    arcade: '<rect class="soft" x="10" y="38" width="44" height="16" rx="5"/><rect x="10" y="38" width="44" height="16" rx="5"/>' +
      '<path d="M24 38 V24"/><circle cx="24" cy="18" r="6"/><circle cx="40" cy="46" r="3"/><circle cx="48" cy="44" r="2.4"/>',
    escape: '<circle class="soft" cx="20" cy="32" r="10"/><circle cx="20" cy="32" r="10"/><circle cx="20" cy="32" r="3.5"/>' +
      '<path d="M30 32 H56M48 32 v8M41 32 v6"/>',
    minigolf: '<ellipse class="soft" cx="32" cy="52" rx="20" ry="5"/><ellipse cx="32" cy="52" rx="20" ry="5"/>' +
      '<ellipse cx="38" cy="52" rx="4" ry="1.5"/><path d="M38 51 V10 L54 16 L38 22"/><circle cx="20" cy="47" r="3.5"/>',
    comedy: '<circle class="soft" cx="32" cy="15" r="7"/><circle cx="32" cy="15" r="7"/><path d="M28 22 h8 l-1 6 h-6 z"/>' +
      '<path d="M32 28 V54M22 56 L32 50 L42 56"/><path d="M14 10 l-4 -3M14 18 h-5M50 10 l4 -3M50 18 h5"/>',
    music: '<path d="M24 46 V14 L50 9 V41"/><path d="M24 22 L50 17"/>' +
      '<ellipse class="soft" cx="19" cy="46" rx="6" ry="4.5"/><ellipse cx="19" cy="46" rx="6" ry="4.5"/>' +
      '<ellipse class="soft" cx="45" cy="41" rx="6" ry="4.5"/><ellipse cx="45" cy="41" rx="6" ry="4.5"/>',
    cinema: '<path class="soft" d="M15 28 H49 L44 56 H20 Z"/><path d="M15 28 H49 L44 56 H20 Z"/><path d="M26 28 L28 56M38 28 L36 56"/>' +
      '<path d="M15 28 q-2 -8 5 -9 q1 -8 9 -6 q3 -6 9 -2 q7 -3 8 5 q6 2 3 12"/>',
    club: '<path d="M32 4 V14"/><circle class="soft" cx="32" cy="32" r="18"/><circle cx="32" cy="32" r="18"/>' +
      '<path d="M14 32 H50M17 23 H47M17 41 H47"/><path d="M32 14 q-10 18 0 36M32 14 q10 18 0 36"/>' +
      '<path d="M54 10 v6M51 13 h6M10 46 v6M7 49 h6"/>',
  };
  ART.shows = ART.music;
  ART.games = ART.bowling;

  // Night out type (build_fun.py) -> picture, when more specific than its sub-group.
  var BY_TYPE = { 'Bowling': 'bowling', 'Billiards': 'billiards', 'Arcade': 'arcade', 'Escape room': 'escape',
    'Mini golf': 'minigolf', 'Comedy': 'comedy', 'Live music': 'music', 'Cinema': 'cinema', 'Karaoke': 'karaoke',
    'Club': 'club', 'Bar': 'bar' };

  // One tint per picture, so a cuisine always looks the same.
  var TINT = { pizza: 'gold', american: 'coral', latin: 'green', japanese: 'pink', chinese: 'coral', korean: 'coral',
    sea: 'green', asianfusion: 'gold', mideast: 'gold', indian: 'gold', european: 'blue', seafood: 'blue',
    healthy: 'green', cafe: 'gold', dessert: 'pink', other: 'blue', bar: 'blue', karaoke: 'pink', bowling: 'green',
    billiards: 'green', arcade: 'blue', escape: 'gold', minigolf: 'green', comedy: 'coral', music: 'coral',
    cinema: 'coral', club: 'pink' };

  function keyFor(v) {
    if (v.kind === 'fun') return BY_TYPE[v.cuisine] || (ART[v.group] ? v.group : 'bar');
    return ART[v.group] ? v.group : 'other';
  }

  // {svg, tint} for a place card.
  function forVenue(v) {
    var k = keyFor(v);
    if (k === 'shows') k = 'music';
    if (k === 'games') k = 'bowling';
    return {
      key: k,
      tint: TINT[k] || 'blue',
      svg: '<svg class="venue-drawing" viewBox="0 0 64 64" aria-hidden="true">' + ART[k] + '</svg>',
    };
  }

  root.PintuArt = { forVenue: forVenue, keys: Object.keys(ART) };
})(window);
