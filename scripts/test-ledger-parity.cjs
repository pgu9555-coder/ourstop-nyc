'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const required = [
  ['three-step navigation', 'ledger-steps'],
  ['people step', 'data-ledger-step="people"'],
  ['expenses step', 'data-ledger-step="expenses"'],
  ['settle step', 'data-ledger-step="settle"'],
  ['people panel', 'data-ledger-panel="people"'],
  ['expense panel', 'data-ledger-panel="expenses"'],
  ['settle panel', 'data-ledger-panel="settle"'],
  ['disabled state logic', 'function updateLedgerSteps()'],
  ['accessible tablist', 'role="tablist"'],
  ['step navigation handler', 'data-ledger-next']
];
for (const [label, needle] of required) assert(html.includes(needle), `${label} missing: ${needle}`);
assert.equal((html.match(/class="ledger-step(?: active)?"/g) || []).length, 3, 'expected exactly three ledger steps');
assert.equal((html.match(/class="(?:card )?ledger-step-panel"/g) || []).length, 3, 'expected exactly three ledger panels');
assert(html.includes("const people=app.trip.members.length>=2"), 'expense step must require two people');
assert(html.includes("const people=app.trip.members.length>=2,expenses=app.trip.expenses.length>0"), 'settlement step must require an expense');
for (const id of ['trip-name','member-name','add-member','expense-note','expense-amount','expense-payer','expense-splits','save-expense','expenses','settlement']) assert(html.includes(`id="${id}"`), `legacy ledger control missing: ${id}`);
console.log(JSON.stringify({ ok: true, checks: required.length + 4 }));
