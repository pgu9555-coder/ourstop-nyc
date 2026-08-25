(function (root) {
  'use strict';

  function init(options) {
    options = options || {};
    var show = typeof options.show === 'function' ? options.show : function () {};
    var STORAGE = {trip: 'pintu_nyc_trips_v1', spinner: 'pintu_nyc_spinner_v1'};
    var LEGACY_STORAGE = {trip: 'midlane_nyc_trips_v1', spinner: 'midlane_nyc_spinner_v1'};
    var $ = function (selector) { return document.querySelector(selector); };
    var $$ = function (selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); };

    function escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
        return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[character];
      });
    }

    function readStored(primary, legacy) {
      try { return JSON.parse(localStorage.getItem(primary) || localStorage.getItem(legacy) || 'null'); }
      catch (error) { return null; }
    }

    function saveStored(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (error) {}
    }

    function loadTrip() {
      var value = readStored(STORAGE.trip, LEGACY_STORAGE.trip);
      if (!value || !Array.isArray(value.members) || !Array.isArray(value.expenses)) return {name: '', members: [], expenses: []};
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
      return Array.isArray(value) ? value.filter(function (name) { return typeof name === 'string' && name.trim(); }).slice(0, 100) : [];
    }

    var state = {trip: loadTrip(), names: loadSpinnerNames(), editingExpense: null, spinning: false};

    function setStatus(id, message, isError) {
      var element = $('#' + id);
      if (!element) return;
      element.textContent = message || '';
      element.classList.toggle('error', !!isError);
    }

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
          var inUse = trip.expenses.some(function (expense) { return expense.payer === name || expense.splitMembers.indexOf(name) >= 0; });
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
          var expense = trip.expenses[Number(button.dataset.editExpense)];
          state.editingExpense = Number(button.dataset.editExpense);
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

      var settlements = root.MidlaneNYCCore ? root.MidlaneNYCCore.settlement(trip.members, trip.expenses) : [];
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
        if (!root.confirm || root.confirm('Clear this local trip and all expenses?')) {
          state.trip = {name: '', members: [], expenses: []};
          resetExpenseForm();
          persistTrip();
          renderTrips();
        }
      });
    }

    $('#add-name').addEventListener('click', addSpinnerName);
    $('#spin-name').addEventListener('keydown', function (event) { if (event.key === 'Enter') addSpinnerName(); });
    $('#spin').addEventListener('click', function () {
      if (state.spinning || state.names.length < 2) { $('#spin-winner').textContent = 'Add two or more names.'; return; }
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
    $('#trip-name').addEventListener('input', function () { state.trip.name = this.value; persistTrip(); });
    $('#add-member-ledger').addEventListener('click', addLedgerMember);
    $('#member-name').addEventListener('keydown', function (event) { if (event.key === 'Enter') addLedgerMember(); });
    $('#cancel-expense').addEventListener('click', resetExpenseForm);
    $('#save-expense').addEventListener('click', function () {
      var note = $('#expense-note').value.trim();
      var cents = Math.round(Number($('#expense-amount').value) * 100);
      if (state.trip.members.length < 2) { setStatus('ledger-status', 'Add at least two people first.', true); return; }
      if (!note || !Number.isSafeInteger(cents) || cents < 1) { setStatus('ledger-status', 'Enter a description and an amount of at least $0.01.', true); return; }
      var expense = {note: note, cents: cents, payer: $('#expense-payer').value, splitMembers: state.trip.members.slice()};
      if (state.editingExpense == null) state.trip.expenses.unshift(expense); else state.trip.expenses[state.editingExpense] = expense;
      resetExpenseForm();
      renderLedger();
    });

    renderSpinner();
    return {
      onShow: function (viewId) {
        if (viewId === 'ledger') renderLedger();
        if (viewId === 'trips') renderTrips();
      },
      renderSpinner: renderSpinner
    };
  }

  root.PintuNYCTools = {init: init};
}(window));
