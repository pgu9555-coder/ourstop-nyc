(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PintuNYCFairness = api;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Route records may use durationMinutes/timeMinutes/duration, transfers,
  // walkMinutes/walkingMinutes, alertCount/alerts, and accessibilityViolations.
  function idOf(value, fallback) {
    if (value && typeof value === 'object') return String(value.id != null ? value.id : value.name);
    return String(value != null ? value : fallback);
  }
  function listOf(value) { return Array.isArray(value) ? value : []; }
  function finite(value, fallback) {
    var n = Number(value);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }
  function memberRequiresAccess(member) {
    return !!(member && typeof member === 'object' &&
      (member.accessible || member.requiresAccessibility || member.wheelchair || member.needsAccessible));
  }
  function candidateAccessible(candidate) {
    if (!candidate || typeof candidate !== 'object') return true;
    if (candidate.accessibility != null) return candidate.accessibility === 'full';
    return candidate.accessible !== false;
  }
  function key(a, b) { return String(a) + '::' + String(b); }

  function chooseRoute(route, mode) {
    if (!route || typeof route !== 'object') return route;
    var choices = [route].concat(listOf(route.routeOptions)).filter(function (choice) {
      return !!normalizeRoute(choice);
    });
    if (!choices.length) return route;
    choices.sort(function (a, b) {
      var left = normalizeRoute(a), right = normalizeRoute(b);
      if (mode === 'fewestTransfers') {
        return compareNumbers(left.transfers, right.transfers) || compareNumbers(left.minutes, right.minutes);
      }
      return compareNumbers(left.minutes, right.minutes) || compareNumbers(left.transfers, right.transfers);
    });
    return choices[0];
  }

  function makeRouteIndex(routeMatrix, mode) {
    var index = Object.create(null);
    function put(member, candidate, route) {
      if (route && typeof route === 'object') index[key(member, candidate)] = chooseRoute(route, mode);
    }
    if (Array.isArray(routeMatrix)) {
      routeMatrix.forEach(function (r) {
        if (!r || typeof r !== 'object') return;
        var member = r.memberId != null ? r.memberId : r.member;
        var candidate = r.candidateId != null ? r.candidateId : r.candidate;
        if (member != null && candidate != null) put(idOf(member), idOf(candidate), r.route || r);
      });
    } else if (routeMatrix && typeof routeMatrix === 'object') {
      Object.keys(routeMatrix).forEach(function (outer) {
        var value = routeMatrix[outer];
        if (!value || typeof value !== 'object') return;
        Object.keys(value).forEach(function (inner) {
          // Object matrices are explicitly member -> candidate. Array records are
          // preferred when IDs could overlap.
          put(outer, inner, value[inner]);
        });
      });
    }
    return index;
  }

  function normalizeRoute(route) {
    if (!route || typeof route !== 'object') return null;
    var minutes = finite(route.durationMinutes, finite(route.timeMinutes,
      finite(route.duration, finite(route.minutes, NaN))));
    if (!Number.isFinite(minutes)) return null;
    return {
      minutes: minutes,
      transfers: finite(route.transfers, finite(route.transferCount, 0)),
      walkMinutes: finite(route.walkMinutes, finite(route.walkingMinutes, finite(route.walk, 0))),
      alertCount: Array.isArray(route.alerts) ? route.alerts.length : finite(route.alertCount, 0),
      accessibilityViolations: finite(route.accessibilityViolations,
        finite(route.accessibilityViolationCount, route.accessible === false ? 1 : 0))
    };
  }

  function round(value) { return Math.round(value * 100) / 100; }
  function compareNumbers(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

  function scoreOne(memberList, candidate, routes, originalIndex) {
    var candidateId = idOf(candidate, originalIndex);
    var times = [], total = 0, transfers = 0, walk = 0, alerts = 0;
    var selectedRoutes = Object.create(null);
    var missingRoutes = [], invalidRoutes = [], accessViolations = 0;
    memberList.forEach(function (member, memberIndex) {
      var memberId = idOf(member, memberIndex);
      var route = routes[key(memberId, candidateId)];
      if (!route) { missingRoutes.push(memberId); return; }
      var normalized = normalizeRoute(route);
      if (!normalized) { invalidRoutes.push(memberId); return; }
      selectedRoutes[memberId] = route;
      times.push(normalized.minutes); total += normalized.minutes;
      transfers += normalized.transfers; walk += normalized.walkMinutes; alerts += normalized.alertCount;
      accessViolations += Math.max(normalized.accessibilityViolations,
        memberRequiresAccess(member) && !candidateAccessible(candidate) ? 1 : 0);
    });
    var valid = !missingRoutes.length && !invalidRoutes.length && times.length === memberList.length;
    var max = times.length ? Math.max.apply(Math, times) : Infinity;
    var mean = times.length ? total / times.length : Infinity;
    var spread = times.length ? max - Math.min.apply(Math, times) : Infinity;
    var variance = times.length ? times.reduce(function (s, n) { return s + Math.pow(n - mean, 2); }, 0) / times.length : Infinity;
    return {
      id: candidateId,
      name: candidate && typeof candidate === 'object' && candidate.name != null ? candidate.name : candidateId,
      candidate: candidate,
      valid: valid,
      times: times,
      max: round(max), total: round(total), mean: round(mean), spread: round(spread), stdDev: round(Math.sqrt(variance)),
      maxTransfers: times.length ? Math.max.apply(Math, memberList.map(function (m, i) {
        var r = routes[key(idOf(m, i), candidateId)]; var n = normalizeRoute(r); return n ? n.transfers : Infinity;
      })) : Infinity,
      totalTransfers: transfers, maxWalk: times.length ? Math.max.apply(Math, memberList.map(function (m, i) {
        var r = routes[key(idOf(m, i), candidateId)]; var n = normalizeRoute(r); return n ? n.walkMinutes : Infinity;
      })) : Infinity,
      alertCount: alerts, accessibilityViolations: accessViolations,
      routes: selectedRoutes,
      missingRoutes: missingRoutes, invalidRoutes: invalidRoutes, _index: originalIndex
    };
  }

  function comparator(mode) {
    var fields = mode === 'fastest' ? ['accessibilityViolations', 'total', 'max', 'spread'] :
      mode === 'fewestTransfers' ? ['accessibilityViolations', 'maxTransfers', 'totalTransfers', 'total', 'max'] :
      ['accessibilityViolations', 'max', 'spread', 'total', 'stdDev'];
    return function (a, b) {
      // Incomplete candidates sort last in every mode.
      if (a.valid !== b.valid) return a.valid ? -1 : 1;
      for (var i = 0; i < fields.length; i++) { var c = compareNumbers(a[fields[i]], b[fields[i]]); if (c) return c; }
      return a._index - b._index;
    };
  }

  function rankCandidates(input, options) {
    input = input || {}; options = options || {};
    var members = listOf(input.members), candidates = listOf(input.candidates);
    var mode = options.sort || options.mode || 'fairest';
    var routes = makeRouteIndex(input.routeMatrix || input.routes, mode);
    var scored = candidates.map(function (candidate, index) { return scoreOne(members, candidate, routes, index); });
    if (options.requireAccessible || options.accessibleOnly) {
      scored = scored.filter(function (item) {
        return item.accessibilityViolations === 0 && candidateAccessible(item.candidate);
      });
    }
    scored.sort(comparator(mode));
    return scored;
  }

  function summarizeCandidate(item) {
    if (!item || !item.valid) return '不可用：缺少或无效路线（' + ((item && item.missingRoutes || []).concat(item && item.invalidRoutes || []).join(', ') || '未知原因') + '）。';
    return item.name + '：最慢 ' + item.max + ' 分钟，平均 ' + item.mean + ' 分钟，总计 ' + item.total +
      ' 分钟；时间差 ' + item.spread + ' 分钟，最多换乘 ' + item.maxTransfers + ' 次，步行最多 ' + item.maxWalk +
      ' 分钟，实时提醒 ' + item.alertCount + ' 条。' + (item.accessibilityViolations ? ' 有 ' + item.accessibilityViolations + ' 个无障碍问题。' : ' 无无障碍问题。');
  }
  return { rankCandidates: rankCandidates, scoreCandidates: rankCandidates, summarizeCandidate: summarizeCandidate };
}));
