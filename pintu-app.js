(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', function () {
    var STORAGE = {
      trip: 'pintu_nyc_trips_v1',
      spinner: 'pintu_nyc_spinner_v1'
    };
    var LEGACY_STORAGE = {
      trip: 'midlane_nyc_trips_v1',
      spinner: 'midlane_nyc_spinner_v1'
    };
    var $ = function (selector) { return document.querySelector(selector); };
    var $$ = function (selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); };
    var nextMemberId = 1;
    var requestVersion = 0;

    function escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
        return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character];
      });
    }

    function readStored(primary, legacy) {
      try {
        return JSON.parse(localStorage.getItem(primary) || localStorage.getItem(legacy) || 'null');
      } catch (error) {
        return null;
      }
    }

    function saveStored(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) {}
    }

    function loadTrip() {
      var value = readStored(STORAGE.trip, LEGACY_STORAGE.trip);
      if (!value || !Array.isArray(value.members) || !Array.isArray(value.expenses)) {
        return {name: '', members: [], expenses: []};
      }
      return {
        name: typeof value.name === 'string' ? value.name : '',
        members: value.members.filter(function (member) { return typeof member === 'string' && member.trim(); }).slice(0, 50),
        expenses: value.expenses.filter(function (expense) {
          return expense && typeof expense.note === 'string' && typeof expense.payer === 'string' &&
            Number.isSafeInteger(expense.cents) && expense.cents > 0 && Array.isArray(expense.splitMembers);
        })
      };
    }

    function loadSpinnerNames() {
      var value = readStored(STORAGE.spinner, LEGACY_STORAGE.spinner);
      return Array.isArray(value) ? value.filter(function (name) {
        return typeof name === 'string' && name.trim();
      }).slice(0, 100) : [];
    }

    function createMember(name) {
      return {
        id: 'member-' + nextMemberId++,
        name: name || 'Friend',
        value: '',
        label: '',
        stationId: '',
        lat: null,
        lng: null
      };
    }

    var state = {
      engine: null,
      members: [createMember('You'), createMember('Friend 2')],
      routeMembers: [],
      matrix: null,
      rankings: {},
      mode: 'fairest',
      selectedIndex: 0,
      map: null,
      trip: loadTrip(),
      names: loadSpinnerNames(),
      editingExpense: null,
      spinning: false
    };

    function setStatus(id, message, isError) {
      var element = $('#' + id);
      if (!element) return;
      element.textContent = message || '';
      element.classList.toggle('error', !!isError);
    }

    function show(viewId) {
      $$('.view').forEach(function (view) { view.classList.toggle('active', view.id === viewId); });
      $$('[data-nav]').forEach(function (button) {
        var active = button.dataset.nav === viewId;
        button.classList.toggle('active', active);
        button.setAttribute('aria-current', active ? 'page' : 'false');
      });
      if (viewId === 'ledger') renderLedger();
      if (viewId === 'trips') renderTrips();
      window.scrollTo(0, 0);
    }

    $$('[data-nav]').forEach(function (button) {
      button.addEventListener('click', function () { show(button.dataset.nav); });
    });
    $$('[data-tool]').forEach(function (button) {
      button.addEventListener('click', function () { show(button.dataset.tool); });
    });
    $$('[data-tools]').forEach(function (button) {
      button.addEventListener('click', function () { show('tools'); });
    });

    function loadEngine() {
      if (state.engine) return Promise.resolve(state.engine);
      if (!window.PintuNYCTransit) return Promise.reject(new Error('The transit engine did not load.'));
      return PintuNYCTransit.load().then(function (engine) {
        state.engine = engine;
        updateDataNote();
        return engine;
      });
    }

    function icon(name) {
      if (name === 'locate') {
        return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
      }
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
    }

    function renderMembers() {
      $('#members').innerHTML = state.members.map(function (member, index) {
        var removable = state.members.length > 2;
        return '<div class="member" data-member="' + index + '">' +
          '<div class="member-head"><span class="member-index" aria-hidden="true">' + (index + 1) + '</span>' +
          '<label class="sr-only" for="person-name-' + index + '">Person ' + (index + 1) + ' name</label>' +
          '<input id="person-name-' + index + '" class="field person-name" maxlength="30" value="' + escapeHtml(member.name) + '" aria-label="Person ' + (index + 1) + ' name">' +
          (removable ? '<button class="icon-btn remove remove-member" type="button" aria-label="Remove ' + escapeHtml(member.name) + '">' + icon('remove') + '</button>' : '') +
          '</div><div class="member-location"><label class="sr-only" for="person-location-' + index + '">Starting point for ' + escapeHtml(member.name) + '</label>' +
          '<input id="person-location-' + index + '" class="field location-input" value="' + escapeHtml(member.value) + '" placeholder="Address or subway station" autocomplete="off">' +
          '<button class="icon-btn locate" type="button" aria-label="Use current location for ' + escapeHtml(member.name) + '">' + icon('locate') + '</button></div></div>' +
          '<div class="suggestions" aria-live="polite"></div>';
      }).join('');

      $$('#members .member').forEach(function (row, index) { bindMemberRow(row, index); });
      $('#add-member').disabled = state.members.length >= 8;
    }

    function bindMemberRow(row, index) {
      var member = state.members[index];
      var nameInput = row.querySelector('.person-name');
      var locationInput = row.querySelector('.location-input');
      var suggestions = row.nextElementSibling;
      var timer = null;
      var localToken = 0;

      nameInput.addEventListener('input', function () {
        member.name = nameInput.value.trim() || 'Person ' + (index + 1);
      });

      locationInput.addEventListener('input', function () {
        var value = locationInput.value.trim();
        member.value = value;
        member.label = value;
        member.stationId = '';
        member.lat = null;
        member.lng = null;
        clearTimeout(timer);
        if (!value) { suggestions.innerHTML = ''; return; }
        timer = setTimeout(function () {
          var token = ++localToken;
          Promise.all([
            loadEngine().then(function (engine) { return engine.searchStations(value, 4); }).catch(function () { return []; }),
            window.PintuNYCMap && PintuNYCMap.autocomplete ? PintuNYCMap.autocomplete(value).catch(function () { return []; }) : Promise.resolve([])
          ]).then(function (groups) {
            if (token !== localToken) return;
            var seen = Object.create(null);
            var hits = groups[0].concat(groups[1]).filter(function (hit) {
              var key = String(hit.label || hit.name || '').toLowerCase();
              if (!key || seen[key]) return false;
              seen[key] = true;
              return true;
            }).slice(0, 7);
            suggestions.innerHTML = hits.map(function (hit, hitIndex) {
              return '<button type="button" data-hit="' + hitIndex + '"><b>' + escapeHtml(hit.label || hit.name) + '</b><small>' +
                escapeHtml(hit.detail || (hit.stationId ? 'MTA subway station' : 'NYC address')) + '</small></button>';
            }).join('');
            suggestions.querySelectorAll('button').forEach(function (button, hitIndex) {
              button.addEventListener('click', function () {
                var hit = hits[hitIndex];
                member.value = hit.label || hit.name;
                member.label = member.value;
                member.stationId = hit.stationId || '';
                member.lat = Number(hit.lat);
                member.lng = Number(hit.lng);
                locationInput.value = member.value;
                suggestions.innerHTML = '';
              });
            });
          });
        }, 220);
      });

      row.querySelector('.locate').addEventListener('click', function () {
        var locate = window.PintuNYCMap && PintuNYCMap.locate;
        if (!locate) { setStatus('plan-status', 'Location is not available in this browser.', true); return; }
        locationInput.value = 'Finding your location…';
        locate().then(function (point) {
          member.stationId = '';
          member.lat = point.lat;
          member.lng = point.lng;
          member.value = 'Current location';
          member.label = member.value;
          locationInput.value = member.value;
          setStatus('plan-status', 'Location added. It stays in this browser.');
        }).catch(function () {
          locationInput.value = member.value || '';
          setStatus('plan-status', 'Could not access your location. Type an address instead.', true);
        });
      });

      var remove = row.querySelector('.remove-member');
      if (remove) remove.addEventListener('click', function () {
        state.members.splice(index, 1);
        renderMembers();
      });
    }

    $('#add-member').addEventListener('click', function () {
      if (state.members.length >= 8) return;
      state.members.push(createMember('Friend ' + (state.members.length + 1)));
      renderMembers();
    });

    function nextFriday() {
      var date = new Date();
      var days = (5 - date.getDay() + 7) % 7;
      if (!days) days = 7;
      date.setDate(date.getDate() + days);
      var month = String(date.getMonth() + 1).padStart(2, '0');
      var day = String(date.getDate()).padStart(2, '0');
      return date.getFullYear() + '-' + month + '-' + day;
    }

    $('#meet-date').value = nextFriday();
    $('#max-walk').addEventListener('input', function () {
      $('#walk-value').textContent = this.value + ' minutes';
    });

    function stationSample(engine, query, line) {
      var results = engine.searchStations(query, 8);
      return results.find(function (item) { return !line || (item.lines || []).indexOf(line) >= 0; }) || results[0];
    }

    $('#sample-trip').addEventListener('click', function () {
      var button = this;
      button.disabled = true;
      button.textContent = 'Loading sample…';
      loadEngine().then(function (engine) {
        var samples = [
          {name: 'You', hit: stationSample(engine, 'W 4 St-Wash Sq')},
          {name: 'Maya', hit: stationSample(engine, 'Astoria-Ditmars')},
          {name: 'Theo', hit: stationSample(engine, 'Bedford Av', 'L')}
        ];
        if (samples.some(function (sample) { return !sample.hit; })) throw new Error('Sample stations were not found.');
        state.members = samples.map(function (sample) {
          var member = createMember(sample.name);
          member.value = sample.hit.label;
          member.label = sample.hit.label;
          member.stationId = sample.hit.stationId;
          member.lat = sample.hit.lat;
          member.lng = sample.hit.lng;
          return member;
        });
        renderMembers();
        setStatus('plan-status', 'Sample ready: Greenwich Village, Astoria, and Williamsburg.');
      }).catch(function (error) {
        setStatus('plan-status', error.message || 'Could not load the sample trip.', true);
      }).finally(function () {
        button.disabled = false;
        button.textContent = 'Use NYC sample';
      });
    });

    function resolveMember(member, index) {
      if (!member.value.trim()) return Promise.reject(new Error('Add a starting point for ' + (member.name || 'person ' + (index + 1)) + '.'));
      if (member.stationId || Number.isFinite(member.lat) && Number.isFinite(member.lng)) return Promise.resolve(member);
      if (!window.PintuNYCMap || !PintuNYCMap.geocode) return Promise.reject(new Error('NYC address search is unavailable.'));
      return PintuNYCMap.geocode(member.value).then(function (point) {
        if (!point) throw new Error('Could not locate “' + member.value + '”. Choose a suggestion or try a subway station.');
        member.label = point.label || member.value;
        member.value = member.label;
        member.lat = point.lat;
        member.lng = point.lng;
        return member;
      });
    }

    function ranking(mode, base, accessibleOnly) {
      return PintuNYCFairness.rankCandidates(base, {sort: mode, requireAccessible: accessibleOnly}).filter(function (result) {
        return result.valid && Number.isFinite(result.max) && Number.isFinite(result.mean);
      });
    }

    function routeFor(memberId, candidateId) {
      var routes = state.matrix && state.matrix.routeMatrix || [];
      return routes.find(function (route) {
        return String(route.memberId) === String(memberId) && String(route.candidateId) === String(candidateId);
      });
    }

    function modeLabel(mode) {
      if (mode === 'fastest') return 'Fastest overall';
      if (mode === 'fewestTransfers') return 'Fewest transfers';
      return 'Fairest';
    }

    function currentResult() {
      var list = state.rankings[state.mode] || [];
      return list[state.selectedIndex] || list[0] || null;
    }

    function lineBadges(lines, accessibility) {
      var badges = (lines || []).slice(0, 10).map(function (line) {
        var info = state.engine && state.engine.routes && state.engine.routes[line] || {};
        var background = /^#[0-9a-f]{6}$/i.test(info.color || '') ? info.color : '#103d35';
        var color = /^#[0-9a-f]{6}$/i.test(info.textColor || '') ? info.textColor : '#ffffff';
        return '<span class="line-badge" style="background:' + background + ';color:' + color + '">' + escapeHtml(info.name || line) + '</span>';
      }).join('');
      var accessNote = accessibility === 'full' ? '<span class="access-note">Fully accessible destination</span>' : '';
      return '<div class="line-badges">' + badges + accessNote + '</div>';
    }

    function renderWinner() {
      var ranked = state.rankings[state.mode] || [];
      var winner = currentResult();
      if (!winner) {
        $('#winner').innerHTML = '<div class="empty">No complete subway routes were found. Increase the walking limit or choose different starting points.</div>';
        $('#alternatives').innerHTML = '';
        return;
      }

      var candidate = winner.candidate || {};
      var routes = state.routeMembers.map(function (member) {
        var route = routeFor(member.id, winner.id);
        if (!route) return '';
        var transferText = route.transfers === 1 ? '1 transfer' : route.transfers + ' transfers';
        return '<div class="route"><span><b>' + escapeHtml(member.name) + '</b><small>' +
          escapeHtml((route.lines || []).join(' · ') || 'Subway') + ' · ' + Math.round(route.walkMinutes) +
          ' min estimated walk · ' + transferText + '</small></span><time>' + Math.round(route.durationMinutes) + ' min</time></div>';
      }).join('');

      $('#winner').innerHTML = '<div class="winner-title"><strong>' + escapeHtml(candidate.name || winner.name) +
        '</strong><b>' + escapeHtml(modeLabel(state.mode)) + '</b></div>' + lineBadges(candidate.lines, candidate.accessibility) +
        '<p class="winner-copy">The longest estimated trip is ' + Math.round(winner.max) + ' minutes, with a ' +
        Math.round(winner.spread) + '-minute gap between the fastest and slowest person.</p>' +
        '<div class="metrics"><div class="metric"><b>' + Math.round(winner.max) + 'm</b><small>longest trip</small></div>' +
        '<div class="metric"><b>' + Math.round(winner.mean) + 'm</b><small>group average</small></div>' +
        '<div class="metric"><b>' + Math.round(winner.maxTransfers) + '</b><small>max transfers</small></div></div>' +
        '<div class="route-list">' + routes + '</div>';

      var alternatives = ranked.map(function (result, index) { return {result: result, index: index}; }).filter(function (item) {
        return item.index !== state.selectedIndex;
      }).slice(0, 3);
      $('#alternatives').innerHTML = alternatives.length ? alternatives.map(function (item) {
        var result = item.result;
        return '<button class="alternative" type="button" data-result-index="' + item.index + '"><span><b>' +
          escapeHtml(result.candidate && result.candidate.name || result.name) + '</b><small>Longest ' + Math.round(result.max) +
          ' min · ' + Math.round(result.spread) + '-min gap · max ' + Math.round(result.maxTransfers) +
          (result.maxTransfers === 1 ? ' transfer' : ' transfers') + '</small></span><time>' + Math.round(result.mean) + 'm avg</time></button>';
      }).join('') : '<div class="empty">No additional complete routes.</div>';
      $$('#alternatives [data-result-index]').forEach(function (button) {
        button.addEventListener('click', function () {
          state.selectedIndex = Number(button.dataset.resultIndex);
          $('#nearby').classList.add('hidden');
          setStatus('nearby-status', '');
          renderWinner();
        });
      });

      var directions = window.PintuNYCMap && PintuNYCMap.directionsUrl ? PintuNYCMap.directionsUrl(candidate) : '#';
      $('#directions-link').href = directions;
      drawMap(winner);
    }

    function originPoint(member) {
      if (Number.isFinite(member.lat) && Number.isFinite(member.lng)) return {lat: member.lat, lng: member.lng, name: member.name};
      var station = state.engine && state.engine.station(member.stationId);
      return station ? {lat: station.lat, lng: station.lng, name: member.name} : null;
    }

    function drawMap(winner) {
      var mapElement = $('#result-map');
      if (state.map) { state.map.remove(); state.map = null; }
      if (!window.PintuNYCMap || typeof window.L === 'undefined') {
        mapElement.innerHTML = '<div class="empty">The map library is unavailable. Your route ranking still works.</div>';
        return;
      }
      var candidate = winner.candidate || {};
      var destination = {lat: Number(candidate.lat), lng: Number(candidate.lng), name: candidate.name || winner.name};
      try {
        mapElement.innerHTML = '';
        state.map = PintuNYCMap.createMap('result-map', destination);
        var origins = state.routeMembers.map(originPoint).filter(Boolean);
        if (PintuNYCMap.addTransitResult) PintuNYCMap.addTransitResult(state.map, origins, destination);
        else PintuNYCMap.addPoints(state.map, origins, destination);
        setTimeout(function () { if (state.map) state.map.invalidateSize(); }, 80);
      } catch (error) {
        mapElement.innerHTML = '<div class="empty">Map preview unavailable.</div>';
      }
    }

    function updateDataNote() {
      var note = $('#data-note');
      var meta = state.engine && state.engine.graph && state.engine.graph.meta;
      if (!note || !meta) return;
      note.textContent = 'MTA static GTFS feed ' + (meta.feedVersion || 'snapshot') + ', valid ' +
        (meta.feedStartDate || 'unknown') + '–' + (meta.feedEndDate || 'unknown') +
        '. Segment times use scheduled medians; waits, transfers, and walks are conservative estimates. No live service status.';
    }

    function renderResults() {
      $$('.tab').forEach(function (button) {
        var active = button.dataset.mode === state.mode;
        button.classList.toggle('active', active);
        button.setAttribute('aria-selected', String(active));
      });
      var purpose = document.querySelector('input[name="purpose"]:checked');
      $('#result-purpose').textContent = purpose ? purpose.value : 'Dinner';
      renderWinner();
      updateDataNote();
    }

    $$('.tab').forEach(function (button) {
      button.addEventListener('click', function () {
        state.mode = button.dataset.mode;
        state.selectedIndex = 0;
        $('#nearby').classList.add('hidden');
        setStatus('nearby-status', '');
        renderResults();
      });
    });

    $('#edit-plan').addEventListener('click', function () {
      if (state.map) { state.map.remove(); state.map = null; }
      $('#result-state').classList.add('hidden');
      $('#plan-state').classList.remove('hidden');
      renderMembers();
      window.scrollTo(0, 0);
    });

    $('#find-fair').addEventListener('click', function () {
      var button = this;
      var version = ++requestVersion;
      var originalContent = button.innerHTML;
      var accessibleOnly = $('#accessible').checked;
      button.disabled = true;
      button.textContent = 'Calculating subway routes…';
      setStatus('plan-status', 'Resolving starting points and loading the MTA schedule graph…');

      Promise.all([
        loadEngine(),
        Promise.all(state.members.map(resolveMember))
      ]).then(function (values) {
        if (version !== requestVersion) return;
        var engine = values[0];
        var resolved = values[1];
        if (resolved.length < 2) throw new Error('Add at least two people.');
        var routeMembers = resolved.map(function (member) {
          return {
            id: member.id,
            name: member.name || 'Friend',
            stationId: member.stationId || undefined,
            lat: member.lat,
            lng: member.lng,
            requiresAccessibility: accessibleOnly
          };
        });
        var departAt = $('#meet-date').value + 'T' + ($('#meet-time').value || '19:00') + ':00';
        state.routeMembers = routeMembers;
        state.matrix = engine.buildRouteMatrix(routeMembers, {
          maxWalkMinutes: Number($('#max-walk').value),
          requireAccessible: accessibleOnly,
          departAt: departAt
        });
        var base = {members: routeMembers, candidates: state.matrix.candidates, routeMatrix: state.matrix.routeMatrix};
        state.rankings = {
          fairest: ranking('fairest', base, accessibleOnly),
          fastest: ranking('fastest', base, accessibleOnly),
          fewestTransfers: ranking('fewestTransfers', base, accessibleOnly)
        };
        if (!state.rankings.fairest.length) {
          throw new Error('No common subway destination fits this plan. Increase max walk, turn off the accessibility filter, or choose subway stations directly.');
        }
        state.mode = 'fairest';
        state.selectedIndex = 0;
        $('#plan-state').classList.add('hidden');
        $('#result-state').classList.remove('hidden');
        setStatus('plan-status', '');
        renderResults();
        window.scrollTo(0, 0);
      }).catch(function (error) {
        setStatus('plan-status', error.message || 'Could not calculate routes.', true);
      }).finally(function () {
        button.disabled = false;
        button.innerHTML = originalContent;
      });
    });

    $('#nearby-button').addEventListener('click', function () {
      var winner = currentResult();
      var candidate = winner && winner.candidate;
      if (!candidate || !window.PintuNYCMap || !PintuNYCMap.nearby) {
        setStatus('nearby-status', 'Nearby search is unavailable right now.', true);
        return;
      }
      var purpose = document.querySelector('input[name="purpose"]:checked');
      setStatus('nearby-status', 'Looking for places near ' + candidate.name + '…');
      PintuNYCMap.nearby(candidate.lat, candidate.lng, purpose ? purpose.value.toLowerCase() : 'dinner').then(function (places) {
        $('#nearby').classList.remove('hidden');
        $('#nearby .nearby').innerHTML = places.length ? places.slice(0, 8).map(function (place) {
          var url = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(place.name + ' near ' + candidate.name + ', NYC');
          return '<div class="poi"><span><b>' + escapeHtml(place.name) + '</b><br><small>' + escapeHtml(place.type || 'Place') +
            ' · ' + escapeHtml(place.distance || '') + ' mi</small></span><a href="' + url + '" target="_blank" rel="noopener">Map</a></div>';
        }).join('') : '<div class="empty">No matching places were returned. Try transit directions and search around the station.</div>';
        setStatus('nearby-status', '');
      }).catch(function () {
        setStatus('nearby-status', 'Nearby search is unavailable right now.', true);
      });
    });

    function shareText() {
      var ranked = (state.rankings[state.mode] || []).slice(0, 3);
      var when = $('#meet-date').value + ' at ' + ($('#meet-time').value || '19:00');
      return 'Pintu NYC · ' + modeLabel(state.mode) + ' meetup options for ' + when + '\n' + ranked.map(function (result, index) {
        return (index + 1) + '. ' + result.name + ' — longest ' + Math.round(result.max) + ' min, average ' + Math.round(result.mean) + ' min';
      }).join('\n') + '\nMTA schedule estimates, not live directions.';
    }

    $('#share-shortlist').addEventListener('click', function () {
      var text = shareText();
      var action;
      if (navigator.share) action = navigator.share({title: 'Pintu NYC meetup shortlist', text: text});
      else if (navigator.clipboard && navigator.clipboard.writeText) action = navigator.clipboard.writeText(text);
      else action = Promise.reject(new Error('Sharing is not supported in this browser.'));
      Promise.resolve(action).then(function () {
        setStatus('nearby-status', navigator.share ? 'Share sheet opened.' : 'Shortlist copied to your clipboard.');
      }).catch(function (error) {
        if (error && error.name === 'AbortError') return;
        setStatus('nearby-status', error.message || 'Could not share the shortlist.', true);
      });
    });

    function renderSpinner() {
      $('#spin-names').innerHTML = state.names.length ? state.names.map(function (name, index) {
        return '<span class="tag" style="display:inline-flex;align-items:center;margin:4px;padding:7px 9px;background:var(--sage);border-radius:99px">' +
          escapeHtml(name) + ' <button type="button" data-remove-name="' + index + '" aria-label="Remove ' + escapeHtml(name) +
          '" style="border:0;background:none;color:var(--orange);cursor:pointer">×</button></span>';
      }).join('') : '<span class="status">No names yet.</span>';
      $$('[data-remove-name]').forEach(function (button) {
        button.addEventListener('click', function () {
          state.names.splice(Number(button.dataset.removeName), 1);
          saveStored(STORAGE.spinner, state.names);
          renderSpinner();
        });
      });
      $('#spin').disabled = state.spinning;
      $('#add-name').disabled = state.spinning;
    }

    function addSpinnerName() {
      var input = $('#spin-name');
      var name = input.value.trim();
      if (!name || state.names.indexOf(name) >= 0 || state.names.length >= 100) return;
      state.names.push(name);
      input.value = '';
      saveStored(STORAGE.spinner, state.names);
      renderSpinner();
    }

    $('#add-name').addEventListener('click', addSpinnerName);
    $('#spin-name').addEventListener('keydown', function (event) { if (event.key === 'Enter') addSpinnerName(); });
    $('#spin').addEventListener('click', function () {
      if (state.spinning || state.names.length < 2) {
        $('#spin-winner').textContent = 'Add two or more names.';
        return;
      }
      state.spinning = true;
      renderSpinner();
      $('#spin-winner').textContent = 'Choosing…';
      var winner = state.names[Math.floor(Math.random() * state.names.length)];
      setTimeout(function () {
        state.spinning = false;
        renderSpinner();
        $('#spin-winner').textContent = winner + ' is up!';
      }, 850);
    });

    function persistTrip() { saveStored(STORAGE.trip, state.trip); }
    function resetExpenseForm() {
      state.editingExpense = null;
      $('#expense-form-title').textContent = 'New expense';
      $('#expense-note').value = '';
      $('#expense-amount').value = '';
      $('#save-expense').textContent = 'Add expense';
      $('#cancel-expense').classList.add('hidden');
      setStatus('ledger-status', '');
    }

    function renderLedger() {
      var trip = state.trip;
      $('#trip-name').value = trip.name || '';
      $('#ledger-members').innerHTML = trip.members.length ? trip.members.map(function (name, index) {
        return '<span class="tag" style="display:inline-flex;align-items:center;margin:3px;padding:7px 9px;background:var(--sage);border-radius:99px">' +
          escapeHtml(name) + '<button type="button" data-remove-ledger-member="' + index + '" aria-label="Remove ' + escapeHtml(name) +
          '" style="border:0;background:none;color:var(--orange);cursor:pointer">×</button></span>';
      }).join('') : '<span class="status">Add at least two people.</span>';
      $('#expense-payer').innerHTML = trip.members.length ? trip.members.map(function (name) {
        return '<option value="' + escapeHtml(name) + '">' + escapeHtml(name) + '</option>';
      }).join('') : '<option value="">Add people first</option>';

      $$('[data-remove-ledger-member]').forEach(function (button) {
        button.addEventListener('click', function () {
          var index = Number(button.dataset.removeLedgerMember);
          var name = trip.members[index];
          var inUse = trip.expenses.some(function (expense) {
            return expense.payer === name || expense.splitMembers.indexOf(name) >= 0;
          });
          if (inUse) { setStatus('ledger-status', 'Delete expenses involving ' + name + ' before removing them.', true); return; }
          trip.members.splice(index, 1);
          persistTrip();
          renderLedger();
        });
      });

      $('#ledger-expenses').innerHTML = trip.expenses.length ? trip.expenses.map(function (expense, index) {
        return '<div class="route"><span><b>' + escapeHtml(expense.note) + '</b><small>Paid by ' + escapeHtml(expense.payer) +
          ' · split ' + expense.splitMembers.length + ' ways<br><button class="back" type="button" data-edit-expense="' + index +
          '">Edit</button> · <button class="back danger" type="button" data-delete-expense="' + index + '">Delete</button></small></span><time>$' +
          (expense.cents / 100).toFixed(2) + '</time></div>';
      }).join('') : '<span class="status">No expenses yet.</span>';

      $$('[data-edit-expense]').forEach(function (button) {
        button.addEventListener('click', function () {
          var index = Number(button.dataset.editExpense);
          var expense = trip.expenses[index];
          state.editingExpense = index;
          $('#expense-form-title').textContent = 'Edit expense';
          $('#expense-note').value = expense.note;
          $('#expense-amount').value = (expense.cents / 100).toFixed(2);
          $('#expense-payer').value = expense.payer;
          $('#save-expense').textContent = 'Save changes';
          $('#cancel-expense').classList.remove('hidden');
          window.scrollTo(0, 0);
        });
      });
      $$('[data-delete-expense]').forEach(function (button) {
        button.addEventListener('click', function () {
          trip.expenses.splice(Number(button.dataset.deleteExpense), 1);
          resetExpenseForm();
          persistTrip();
          renderLedger();
        });
      });

      var settlements = window.MidlaneNYCCore ? MidlaneNYCCore.settlement(trip.members, trip.expenses) : [];
      $('#settlement').classList.toggle('hidden', !settlements.length);
      $('#settlement').innerHTML = settlements.length ? '<b>Settle up</b><br>' + settlements.map(function (item) {
        return escapeHtml(item.from) + ' → ' + escapeHtml(item.to) + ' $' + (item.cents / 100).toFixed(2);
      }).join('<br>') : '';
      persistTrip();
    }

    function addLedgerMember() {
      var input = $('#member-name');
      var name = input.value.trim();
      if (!name || state.trip.members.indexOf(name) >= 0) return;
      state.trip.members.push(name);
      input.value = '';
      renderLedger();
    }

    $('#trip-name').addEventListener('input', function () {
      state.trip.name = this.value;
      persistTrip();
    });
    $('#add-member-ledger').addEventListener('click', addLedgerMember);
    $('#member-name').addEventListener('keydown', function (event) { if (event.key === 'Enter') addLedgerMember(); });
    $('#cancel-expense').addEventListener('click', resetExpenseForm);
    $('#save-expense').addEventListener('click', function () {
      var note = $('#expense-note').value.trim();
      var cents = Math.round(Number($('#expense-amount').value) * 100);
      if (state.trip.members.length < 2) { setStatus('ledger-status', 'Add at least two people first.', true); return; }
      if (!note || !Number.isSafeInteger(cents) || cents < 1) { setStatus('ledger-status', 'Enter a description and an amount of at least $0.01.', true); return; }
      var expense = {
        note: note,
        cents: cents,
        payer: $('#expense-payer').value,
        splitMembers: state.trip.members.slice()
      };
      if (state.editingExpense == null) state.trip.expenses.unshift(expense);
      else state.trip.expenses[state.editingExpense] = expense;
      resetExpenseForm();
      renderLedger();
    });

    function renderTrips() {
      var trip = state.trip;
      var total = trip.expenses.reduce(function (sum, expense) { return sum + expense.cents; }, 0);
      $('#trip-list').innerHTML = trip.name || trip.expenses.length ? '<b>' + escapeHtml(trip.name || 'Untitled trip') + '</b><p class="lead">' +
        trip.members.length + ' people · ' + trip.expenses.length + ' expenses · $' + (total / 100).toFixed(2) +
        '</p><div class="inline"><button id="open-ledger" class="btn secondary" type="button">Open ledger</button><button id="clear-trip" class="btn outline danger" type="button">Clear trip</button></div>' :
        '<span class="empty">No saved trip yet. Start one in Group ledger.</span>';
      var open = $('#open-ledger');
      var clear = $('#clear-trip');
      if (open) open.addEventListener('click', function () { show('ledger'); });
      if (clear) clear.addEventListener('click', function () {
        if (!window.confirm || window.confirm('Clear this local trip and all expenses?')) {
          state.trip = {name: '', members: [], expenses: []};
          resetExpenseForm();
          persistTrip();
          renderTrips();
        }
      });
    }

    renderMembers();
    renderSpinner();
    updateDataNote();
  });
}());
