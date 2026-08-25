(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PintuNYCTransit = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_DATA_URL = 'data/nyc-subway-graph.json';
  var loadPromise = null;

  function finite(value) { return Number.isFinite(Number(value)); }
  function round(value, places) {
    var multiplier = Math.pow(10, places == null ? 1 : places);
    return Math.round(value * multiplier) / multiplier;
  }
  function radians(value) { return value * Math.PI / 180; }
  function miles(a, b) {
    var earth = 3958.8;
    var dLat = radians(b.lat - a.lat);
    var dLng = radians(b.lng - a.lng);
    var value = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dLng / 2) ** 2;
    return earth * 2 * Math.asin(Math.sqrt(value));
  }
  function walkMinutes(distanceMiles) { return Math.max(1, distanceMiles / 3 * 60 + 1); }
  function normalizedLine(route, routeInfo) {
    return routeInfo && routeInfo[route] && routeInfo[route].name || route;
  }
  function waitMinutes(route, dateValue) {
    var date = dateValue ? new Date(dateValue) : new Date();
    var hour = Number.isNaN(date.getTime()) ? 19 : date.getHours();
    var day = Number.isNaN(date.getTime()) ? 5 : date.getDay();
    var weekend = day === 0 || day === 6;
    var late = hour < 6 || hour >= 23;
    var peak = !weekend && ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 20));
    var base = late ? 9 : weekend ? 6 : peak ? 3.5 : 5;
    if (/^(FS|GS|H|SI)$/.test(route)) base += 2;
    return base;
  }

  function Heap() { this.values = []; }
  Heap.prototype.push = function (value) {
    var values = this.values;
    values.push(value);
    var index = values.length - 1;
    while (index > 0) {
      var parent = Math.floor((index - 1) / 2);
      if (values[parent].priority <= value.priority) break;
      values[index] = values[parent];
      index = parent;
    }
    values[index] = value;
  };
  Heap.prototype.pop = function () {
    var values = this.values;
    if (!values.length) return null;
    var first = values[0];
    var last = values.pop();
    if (values.length) {
      var index = 0;
      while (true) {
        var left = index * 2 + 1;
        var right = left + 1;
        if (left >= values.length) break;
        var child = right < values.length && values[right].priority < values[left].priority ? right : left;
        if (values[child].priority >= last.priority) break;
        values[index] = values[child];
        index = child;
      }
      values[index] = last;
    }
    return first;
  };

  function createEngine(graph) {
    if (!graph || !Array.isArray(graph.stations) || !Array.isArray(graph.edges)) throw Error('Invalid NYC subway graph.');
    var stations = graph.stations.slice();
    var routes = graph.routes || {};
    var byId = Object.create(null);
    var adjacency = Object.create(null);
    stations.forEach(function (station) {
      byId[station.id] = station;
      adjacency[station.id] = [];
    });
    graph.edges.forEach(function (edge) {
      if (adjacency[edge.from] && byId[edge.to] && finite(edge.minutes)) adjacency[edge.from].push(edge);
    });

    function station(id) { return byId[String(id)] || null; }
    function stationDetail(item) {
      var lines = (item.lines || []).map(function (line) { return normalizedLine(line, routes); });
      return item.borough + (lines.length ? ' · ' + lines.join(' ') : '');
    }
    function searchStations(query, limit) {
      var needle = String(query || '').trim().toLowerCase();
      if (needle.length < 1) return [];
      var parts = needle.split(/\s+/).filter(Boolean);
      return stations.map(function (item) {
        var name = item.name.toLowerCase();
        var aliases = (item.aliases || []).join(' ').toLowerCase();
        var haystack = [name, aliases, item.borough, (item.lines || []).join(' ')].join(' ').toLowerCase();
        if (!parts.every(function (part) { return haystack.indexOf(part) >= 0; })) return null;
        var score = name === needle ? 0 : name.indexOf(needle) === 0 ? 1 : name.indexOf(needle) >= 0 ? 2 : aliases.indexOf(needle) >= 0 ? 3 : 4;
        return {
          id: item.id,
          stationId: item.id,
          label: item.name,
          detail: stationDetail(item),
          lat: item.lat,
          lng: item.lng,
          lines: item.lines,
          accessibility: item.accessibility,
          score: score
        };
      }).filter(Boolean).sort(function (a, b) {
        return a.score - b.score || a.label.localeCompare(b.label);
      }).slice(0, limit || 6);
    }
    function nearestStations(point, limit) {
      if (!point || !finite(point.lat) || !finite(point.lng)) return [];
      return stations.map(function (item) {
        var distance = miles(point, item);
        return {
          station: item,
          distanceMiles: distance,
          walkMinutes: walkMinutes(distance)
        };
      }).sort(function (a, b) { return a.distanceMiles - b.distanceMiles; }).slice(0, limit || 3);
    }
    function routesFrom(origin, options) {
      options = options || {};
      var maxWalk = Math.max(3, Number(options.maxWalkMinutes) || 12);
      var transferPenalty = Math.max(1, Number(options.transferPenaltyMinutes) || 4);
      var starts;
      if (origin.stationId && byId[origin.stationId]) {
        starts = [{station: byId[origin.stationId], distanceMiles: 0, walkMinutes: 0}];
      } else {
        starts = nearestStations(origin, 5);
        starts = starts.filter(function (item) { return item.walkMinutes <= maxWalk; }).slice(0, 3);
      }
      if (!starts.length) return Object.create(null);

      var bestState = Object.create(null);
      var bestStation = Object.create(null);
      var heap = new Heap();
      starts.forEach(function (start) {
        var key = start.station.id + '|';
        var state = {
          stationId: start.station.id,
          route: '',
          minutes: start.walkMinutes,
          transfers: 0,
          walkMinutes: start.walkMinutes,
          lines: []
        };
        if (!bestState[key] || state.minutes < bestState[key].minutes) {
          bestState[key] = state;
          heap.push({priority: state.minutes, key: key, state: state});
        }
      });

      while (heap.values.length) {
        var currentItem = heap.pop();
        var current = currentItem.state;
        if (bestState[currentItem.key] !== current) continue;
        var existing = bestStation[current.stationId];
        if (!existing || current.minutes < existing.minutes ||
            (current.minutes === existing.minutes && current.transfers < existing.transfers)) {
          bestStation[current.stationId] = current;
        }
        adjacency[current.stationId].forEach(function (edge) {
          var changing = current.route && current.route !== edge.route;
          var boarding = !current.route;
          var addedWait = boarding || changing ? waitMinutes(edge.route, options.departAt) : 0;
          var minutes = current.minutes + Number(edge.minutes) + addedWait + (changing ? transferPenalty : 0);
          var transfers = current.transfers + (changing ? 1 : 0);
          var nextKey = edge.to + '|' + edge.route;
          var old = bestState[nextKey];
          if (old && (old.minutes < minutes || old.minutes === minutes && old.transfers <= transfers)) return;
          var lines = current.lines.slice();
          var displayLine = normalizedLine(edge.route, routes);
          if (lines[lines.length - 1] !== displayLine) lines.push(displayLine);
          var next = {
            stationId: edge.to,
            route: edge.route,
            minutes: minutes,
            transfers: transfers,
            walkMinutes: current.walkMinutes,
            lines: lines
          };
          bestState[nextKey] = next;
          heap.push({priority: minutes + transfers * 0.01, key: nextKey, state: next});
        });
      }

      Object.keys(bestStation).forEach(function (stationId) {
        var item = bestStation[stationId];
        item.durationMinutes = round(item.minutes, 0);
        item.walkMinutes = round(item.walkMinutes, 0);
        item.accessibilityViolations = options.requireAccessible && byId[stationId].accessibility !== 'full' ? 1 : 0;
      });
      return bestStation;
    }
    function buildRouteMatrix(members, options) {
      var candidates = stations.filter(function (candidate) {
        return !options || !options.requireAccessible || candidate.accessibility === 'full';
      });
      var routeMatrix = [];
      members.forEach(function (member, memberIndex) {
        var results = routesFrom(member, options);
        candidates.forEach(function (candidate) {
          var route = results[candidate.id];
          if (!route) return;
          routeMatrix.push({
            memberId: member.id != null ? String(member.id) : String(memberIndex),
            candidateId: candidate.id,
            durationMinutes: route.durationMinutes,
            transfers: route.transfers,
            walkMinutes: route.walkMinutes,
            lines: route.lines,
            accessibilityViolations: route.accessibilityViolations
          });
        });
      });
      return {members: members, candidates: candidates, routeMatrix: routeMatrix};
    }
    return {
      graph: graph,
      stations: stations,
      routes: routes,
      station: station,
      stationDetail: stationDetail,
      searchStations: searchStations,
      nearestStations: nearestStations,
      routesFrom: routesFrom,
      buildRouteMatrix: buildRouteMatrix
    };
  }

  function load(url) {
    if (loadPromise && (!url || url === DEFAULT_DATA_URL)) return loadPromise;
    var promise = fetch(url || DEFAULT_DATA_URL, {headers: {Accept: 'application/json'}}).then(function (response) {
      if (!response.ok) throw Error('The local MTA schedule graph could not be loaded.');
      return response.json();
    }).then(createEngine);
    if (!url || url === DEFAULT_DATA_URL) loadPromise = promise;
    return promise;
  }

  return {
    DEFAULT_DATA_URL: DEFAULT_DATA_URL,
    createEngine: createEngine,
    load: load,
    miles: miles,
    walkMinutes: walkMinutes,
    waitMinutes: waitMinutes
  };
}));
