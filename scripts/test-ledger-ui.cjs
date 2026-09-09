'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('C:/Users/BitAltas/AppData/Local/OpenAI/Codex/runtimes/cua_node/b474a88d5d105afa/bin/node_modules/playwright');
const roomAction = require('../api/rooms/action.js');

const root = path.resolve(__dirname, '..');
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/nyc-core.js', ['nyc-core.js', 'text/javascript; charset=utf-8']],
  ['/nyc-map-adapter.js', ['nyc-map-adapter.js', 'text/javascript; charset=utf-8']],
  ['/nyc-room-adapter.js', ['nyc-room-adapter.js', 'text/javascript; charset=utf-8']],
  ['/nyc-route-adapter.js', ['nyc-route-adapter.js', 'text/javascript; charset=utf-8']]
]);

function roomData(room, uid) {
  const member = room.memberships.find(item => item.uid === uid);
  const publicRoom = structuredClone(room); delete publicRoom.memberships;
  publicRoom.members = room.memberships.map(item => ({ uid: item.uid, name: item.display_name, role: item.role, isOwner: item.role === 'owner' }));
  return { docId: room.docId, code: room.code, type: 'ledger', toolType: 'ledger', room: publicRoom, viewer: member && { uid: member.uid, name: member.display_name, isOwner: member.role === 'owner', membershipEpoch: member.membership_epoch } };
}

async function main() {
  const rooms = [];
  let holdNextSync = false;
  let releaseHeldSync = null;
  let announceHeldSync = null;
  let failNextSync = false;
  let offlineSync = false;
  let syncWrites = 0;
  let leaveActions = 0;
  const waitForGate = (promise, label) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} did not start`)), 5000))]);
  const server = http.createServer((req, res) => {
    const asset = assets.get(new URL(req.url, 'http://localhost').pathname);
    if (!asset) { res.statusCode = 404; return res.end('Not found'); }
    res.setHeader('content-type', asset[1]); res.end(fs.readFileSync(path.join(root, asset[0])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  async function configureContext(context, uid) {
    await context.addInitScript(() => { window.MIDLANE_SUPABASE_URL = 'https://mock.supabase.co'; window.MIDLANE_SUPABASE_PUBLISHABLE_KEY = 'public-test-key'; });
    await context.route('https://mock.supabase.co/auth/v1/signup', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ access_token: `${uid}-token`, refresh_token: `${uid}-refresh`, user: { id: uid } }) }));
    await context.route('**/api/rooms/action', async route => {
    const payload = JSON.parse(route.request().postData() || '{}'); let data;
    if (payload.action === 'listMyRooms') data = { rooms: rooms.filter(room => room.memberships.some(item => item.uid === uid)).map(room => roomData(room, uid)) };
    else if (payload.action === 'create') {
      const ordinal = rooms.length + 1; const name = payload.room.name; const displayName = payload.room.members[0].name; const now = Date.now();
      const memberships = [{ uid, display_name: displayName, role: 'owner', membership_epoch: `epoch_${uid}_123456` }];
      const ledger = roomAction._test.reconcileLedgerMemberships(roomAction._test.baseState(`ROOM00${ordinal}A`, 'ledger', name).ledger, memberships, now, uid);
      Object.assign(ledger, { nameUpdatedAt: now, revision: now, updatedAt: now, updatedBy: uid });
      const room = { docId: `ledger-room-${ordinal}`, id: `ledger-room-${ordinal}`, code: `ROOM00${ordinal}A`, toolType: 'ledger', name, revision: 0, memberships, ledger };
      rooms.push(room); data = roomData(room, uid);
    } else if (payload.action === 'join') {
      const room = rooms.find(item => item.code === payload.code); assert(room, 'mock room must exist');
      if (!room.memberships.some(item => item.uid === uid)) room.memberships.push({ uid, display_name: payload.name, role: 'member', membership_epoch: `epoch_${uid}_123456` });
      const now = Date.now(); room.ledger = roomAction._test.normalizeLedger(roomAction._test.reconcileLedgerMemberships(room.ledger, room.memberships, now, uid), now, true); room.revision += 1; data = roomData(room, uid);
    } else if (payload.action === 'syncLedger') {
      syncWrites += 1;
      if (offlineSync || failNextSync) { failNextSync = false; return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'offline' }) }); }
      if (holdNextSync) {
        holdNextSync = false;
        if (announceHeldSync) announceHeldSync();
        await new Promise(resolve => { releaseHeldSync = resolve; });
      }
      const room = rooms.find(item => item.docId === payload.docId); const now = Date.now(); const incoming = roomAction._test.normalizeLedger(payload.ledger, now, false); const current = roomAction._test.normalizeLedger(room.ledger, now, true); const merged = roomAction._test.normalizeLedger(roomAction._test.mergeLedgers(incoming, current), now, true); merged.revision = Math.max(now, current.revision, current.updatedAt) + 1; merged.updatedAt = merged.revision; merged.updatedBy = uid; room.ledger = merged; room.name = merged.name || room.name; room.revision += 1; data = { ledger: structuredClone(merged), ...roomData(room, uid) };
    } else if (payload.action === 'leave' || payload.action === 'disband') {
      leaveActions += 1; const room = rooms.find(item => item.docId === payload.docId); data = roomData(room, uid);
    } else if (payload.action === 'getRoom') {
      const room = rooms.find(item => item.docId === payload.docId); data = roomData(room, uid);
    } else throw new Error(`Unexpected action ${payload.action}`);
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data }) });
    });
  }
  const context = await browser.newContext(); const guestContext = await browser.newContext();
  await configureContext(context, 'owner-ui'); await configureContext(guestContext, 'guest-ui');
  const page = await context.newPage(); const guestPage = await guestContext.newPage();
  try {
    await page.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-open="ledger"]').click(); await page.locator('#ledger-owner-name').fill('Owner'); await page.locator('#ledger-create').click(); await page.waitForSelector('#ledger-room-active:not(.hidden)');
    await page.waitForFunction(() => document.querySelector('#members')?.textContent.includes('Owner')); assert.equal(await page.locator('#members .member').count(), 1, 'room creator must automatically be a ledger member');
    await guestPage.goto(`http://127.0.0.1:${server.address().port}`, { waitUntil: 'domcontentloaded' }); await guestPage.locator('#home-name').fill('Guest'); await guestPage.locator('#home-code').fill(rooms[0].code); await guestPage.locator('#home-join').click(); await guestPage.waitForSelector('#ledger.active'); await guestPage.waitForFunction(() => document.querySelector('#members')?.textContent.includes('Owner') && document.querySelector('#members')?.textContent.includes('Guest')); assert.equal(await guestPage.locator('#members .member').count(), 2, 'room joiner must automatically be a ledger member');
    await page.waitForFunction(() => document.querySelector('#members')?.textContent.includes('Guest'), null, { timeout: 5000 }); await page.locator('#trip-name').fill('First NYC Trip');
    // The ledger mirrors the Chinese app's three-pane flow: move from people
    // to expenses before interacting with expense controls.
    await page.locator('[data-ledger-next="expenses"]').click(); await page.waitForFunction(() => document.querySelector('#ledger-expenses')?.hidden === false);
    const members = rooms[0].ledger.members; const owner = members.find(member => member.name === 'Owner'); const friend = members.find(member => member.name === 'Guest'); assert(owner && friend);
    await page.locator(`[data-split-member="${friend.id}"]`).click(); await page.locator('#expense-note').fill('Dinner'); await page.locator('#expense-amount').fill('24'); await page.locator('#save-expense').click(); await page.waitForTimeout(750);
    assert.equal(rooms[0].ledger.expenses.length, 1); assert.deepStrictEqual(rooms[0].ledger.expenses[0].splitIds, [owner.id]);
    const expenseWrites = syncWrites;
    for (const invalid of ['1e3', '1.234', '-1', '10000000000.01']) {
      await page.locator('#expense-note').fill(`Invalid ${invalid}`); await page.locator('#expense-amount').fill(invalid);
      page.once('dialog', dialog => { assert.match(dialog.message(), /USD|two decimal|小数|10,000,000,000/i); dialog.accept(); });
      await page.locator('#save-expense').click();
    }
    assert.equal(rooms[0].ledger.expenses.length, 1, 'invalid USD amounts must not add expenses');
    const localAfterInvalidAdds = await page.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_trips_v2')).expenses);
    assert.equal(localAfterInvalidAdds.length, 1, 'invalid USD amounts must not mutate the local ledger');
    await page.waitForTimeout(700);
    assert.equal(syncWrites, expenseWrites, 'invalid USD amounts must not sync the ledger');
    await page.locator('#expense-note').fill('Cents exact'); await page.locator('#expense-amount').fill('0.29'); await page.locator('#save-expense').click(); await page.waitForTimeout(750);
    assert.equal(rooms[0].ledger.expenses.find(expense => expense.desc === 'Cents exact').amountCents, 29, '0.29 must be stored as 29 cents');
    const original = rooms[0].ledger.expenses.find(expense => expense.desc === 'Cents exact');
    await page.locator(`[data-edit="${original.id}"]`).click(); await page.locator('#expense-amount').fill('1.234');
    page.once('dialog', dialog => { assert.match(dialog.message(), /USD|two decimal|小数/i); dialog.accept(); });
    const editWrites = syncWrites;
    await page.locator('#save-expense').click();
    assert.equal(rooms[0].ledger.expenses.find(expense => expense.id === original.id).amountCents, 29, 'invalid edit must preserve original expense');
    assert.equal(await page.evaluate(expenseId => JSON.parse(localStorage.getItem('midlane_nyc_trips_v2')).expenses.find(expense => expense.id === expenseId).cents, original.id), 29, 'invalid edit must preserve the local expense');
    await page.waitForTimeout(700);
    assert.equal(syncWrites, editWrites, 'invalid edit must not sync the ledger');
    assert.equal(rooms[0].ledger.expenses.length, 2, 'valid cents save must leave exactly two expenses');
    await page.locator('#ledger-new').click(); await page.locator('#ledger-owner-name').fill('Owner'); await page.locator('#ledger-create').click(); await page.waitForSelector('#ledger-room-active:not(.hidden)'); await page.locator('#trip-name').fill('Second NYC Trip'); await page.waitForTimeout(750);
    await page.locator('[data-nav="trips"]').click(); await page.waitForFunction(() => document.querySelectorAll('[data-room-doc]').length === 2); assert((await page.locator('#cloud-rooms').textContent()).includes('First NYC Trip')); assert((await page.locator('#cloud-rooms').textContent()).includes('Second NYC Trip'));
    await page.locator('[data-room-doc="ledger-room-1"]').click(); await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'First NYC Trip'); assert((await page.locator('#expenses').textContent()).includes('Dinner')); assert((await page.locator('#expenses').textContent()).includes('shared by Owner'));

    /* A debounced save must keep the ledger snapshot and docId from the same
       room even if the user switches ledgers before the timer fires. */
    await page.evaluate(() => {
      const input = document.querySelector('#trip-name'); input.value = 'Debounced First Trip'; input.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('[data-nav="trips"]').click(); document.querySelector('[data-room-doc="ledger-room-2"]').click();
    });
    await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'Second NYC Trip'); await page.waitForTimeout(700);
    assert.equal(rooms[0].ledger.name, 'Debounced First Trip', 'debounced save must reach its original room');
    assert.equal(rooms[1].ledger.name, 'Second NYC Trip', 'debounced save must not overwrite the newly opened room');
    assert.equal(rooms[1].ledger.expenses.length, 0, 'switching during debounce must not copy expenses across rooms');

    /* Repeat while the old room request is already in flight. Its completion
       must not clear or block the active room's independent sync state. */
    await page.locator('[data-nav="trips"]').click(); await page.locator('[data-room-doc="ledger-room-1"]').click(); await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'Debounced First Trip');
    const heldStarted = new Promise(resolve => { announceHeldSync = resolve; }); holdNextSync = true;
    await page.locator('#trip-name').fill('In-flight First Trip'); await heldStarted;
    await page.locator('[data-nav="trips"]').click(); await page.locator('[data-room-doc="ledger-room-2"]').click(); await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'Second NYC Trip');
    releaseHeldSync(); releaseHeldSync = null; announceHeldSync = null; await page.waitForTimeout(250);
    assert.equal(rooms[0].ledger.name, 'In-flight First Trip', 'in-flight save must finish against its original room');
    assert.equal(rooms[1].ledger.name, 'Second NYC Trip', 'in-flight completion must not overwrite the active room');
    await page.locator('#trip-name').fill('Second Trip Still Syncs'); await page.waitForTimeout(700);
    assert.equal(rooms[1].ledger.name, 'Second Trip Still Syncs', 'active room must remain syncable after an old room request completes');

    /* If a save finishes while Trips is visible, its cached card must refresh
       immediately instead of keeping the pre-sync snapshot until navigation. */
    await page.locator('[data-nav="trips"]').click(); await page.locator('[data-room-doc="ledger-room-1"]').click(); await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'In-flight First Trip');
    const tripsSyncStarted = new Promise(resolve => { announceHeldSync = resolve; }); holdNextSync = true;
    await page.locator('#trip-name').fill('Trips Background Refresh'); await tripsSyncStarted;
    await page.locator('[data-nav="trips"]').click(); await page.waitForFunction(() => document.querySelector('[data-room-doc="ledger-room-1"]'));
    assert(!(await page.locator('[data-room-doc="ledger-room-1"]').textContent()).includes('Trips Background Refresh'), 'Trips should initially show the pre-sync snapshot while the request is held');
    releaseHeldSync(); releaseHeldSync = null; announceHeldSync = null;
    await page.waitForFunction(() => document.querySelector('[data-room-doc="ledger-room-1"]')?.textContent.includes('Trips Background Refresh'));
    assert.equal(rooms[0].ledger.name, 'Trips Background Refresh', 'background save must update the room before refreshing Trips');

    /* Creating and renaming can happen in the same millisecond. Force the
       browser clock to the stored name version and require a strictly newer
       mutation timestamp so the default server name cannot win the tie. */
    await page.locator('[data-room-doc="ledger-room-1"]').click(); await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'Trips Background Refresh');
    const storedNameTimestamp = rooms[0].ledger.nameUpdatedAt;
    await page.evaluate((stamp) => {
      const originalNow = Date.now; Date.now = () => stamp;
      try { const input = document.querySelector('#trip-name'); input.value = 'Same Millisecond Rename'; input.dispatchEvent(new Event('input', { bubbles: true })); }
      finally { Date.now = originalNow; }
    }, storedNameTimestamp);
    await page.waitForTimeout(700);
    assert.equal(rooms[0].ledger.name, 'Same Millisecond Rename', 'same-millisecond rename must beat the stored default/name version');
    assert(rooms[0].ledger.nameUpdatedAt > storedNameTimestamp, 'local ledger name timestamps must increase monotonically');

    /* An old acknowledgement may only clear its own mutation. Hold request 1,
       persist request 2, then hold request 2 as well so the durable entry can
       be inspected between acknowledgements. Keep a second document sentinel
       to catch implementations that remove the whole outbox key. */
    await page.evaluate(() => localStorage.removeItem('midlane_nyc_ledger_outbox_v1'));
    let firstMutationStarted = new Promise(resolve => { announceHeldSync = resolve; }); holdNextSync = true;
    await page.locator('#trip-name').fill('Mutation One'); await waitForGate(firstMutationStarted, 'first held sync');
    const firstMutation = await page.evaluate(() => Number(JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1')).entries['ledger-room-1'].mutation));
    await page.evaluate(() => { const outbox = JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1')); outbox.entries['ledger-room-2'] = { version: 1, docId: 'ledger-room-2', membershipEpoch: 'sentinel-epoch', mutation: 700, pendingPayload: { name: 'sentinel' }, localTrip: { name: 'sentinel' }, dirty: true }; localStorage.setItem('midlane_nyc_ledger_outbox_v1', JSON.stringify(outbox)); });
    let secondMutationStarted = new Promise(resolve => { announceHeldSync = resolve; }); holdNextSync = true;
    await page.locator('#trip-name').fill('Mutation Two'); releaseHeldSync(); releaseHeldSync = null; await waitForGate(secondMutationStarted, 'second held sync'); announceHeldSync = null;
    const pendingAfterEdit = await page.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1')).entries['ledger-room-1']);
    assert(pendingAfterEdit.mutation > firstMutation && pendingAfterEdit.pendingPayload.name === 'Mutation Two', 'new mutation must durably replace the pending payload');
    releaseHeldSync(); releaseHeldSync = null; announceHeldSync = null;
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('synced'));
    assert.equal(rooms[0].ledger.name, 'Mutation Two', 'latest mutation must reach cloud after both acknowledgements');
    const remainingOutbox = await page.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1')).entries);
    assert.equal(remainingOutbox['ledger-room-1'], undefined, 'latest acknowledgement must clear document A');
    assert.equal(remainingOutbox['ledger-room-2'].pendingPayload.name, 'sentinel', 'acknowledging A must preserve document B');
    await page.evaluate(() => localStorage.removeItem('midlane_nyc_ledger_outbox_v1'));

    /* A failed write must remain durable across reload and must not be
       replaced by the older cloud snapshot. Once connectivity returns, a
       later mutation retries and clears the matching outbox entry. */
    const writesBeforeOffline = syncWrites;
    offlineSync = true;
    await page.locator('#trip-name').fill('Offline Durable Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('offline'));
    assert.equal(rooms[0].ledger.name, 'Mutation Two', 'failed write must not update cloud snapshot');
    assert(await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1') || '{}').entries || {}).length === 1), 'failed write must persist a per-doc outbox entry');
    await page.reload();
    await page.waitForSelector('#home.active');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1') || '{}').entries?.['ledger-room-1']?.pendingPayload?.name === 'Offline Durable Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('offline'));
    assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('midlane_nyc_trips_v2'))).name, 'Offline Durable Trip', 'reload must preserve the pending local trip before cloud hydration');
    assert.equal(rooms[0].ledger.name, 'Mutation Two', 'initial refresh must not replace the restored pending ledger');
    offlineSync = false;
    await page.waitForFunction(() => localStorage.getItem('midlane_nyc_ledger_outbox_v1') === null);
    assert.equal(rooms[0].ledger.name, 'Offline Durable Trip', 'recovered mutation must reach cloud');
    await page.locator('[data-open="ledger"]').click(); await page.waitForSelector('#ledger.active');
    await page.waitForFunction(() => document.querySelector('#trip-name')?.value === 'Offline Durable Trip');
    assert(syncWrites > writesBeforeOffline, 'offline flow must attempt a ledger write');
    const writesBeforeStorageFailure = syncWrites;
    await page.evaluate(() => { window.__storageSetItem = Storage.prototype.setItem; Storage.prototype.setItem = function(key, value) { if (key === 'midlane_nyc_ledger_outbox_v1') throw new Error('quota'); return window.__storageSetItem.call(this, key, value); }; });
    await page.locator('#trip-name').fill('Storage Blocked Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('blocked'));
    assert.equal(syncWrites, writesBeforeStorageFailure, 'storage failure must prevent network ledger write');
    await page.evaluate(() => { Storage.prototype.setItem = window.__storageSetItem; delete window.__storageSetItem; });
    await page.locator('#trip-name').fill('Storage Recovered Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('synced'));
    assert.equal(rooms[0].ledger.name, 'Storage Recovered Trip', 'storage recovery must allow a later edit to sync');
    let raceStarted = new Promise(resolve => { announceHeldSync = resolve; }); holdNextSync = true;
    await page.locator('#trip-name').fill('Race Mutation One'); await waitForGate(raceStarted, 'race held sync');
    await page.evaluate(() => { window.__storageSetItemRace = Storage.prototype.setItem; Storage.prototype.setItem = function(key, value) { if (key === 'midlane_nyc_ledger_outbox_v1') throw new Error('quota'); return window.__storageSetItemRace.call(this, key, value); }; });
    await page.locator('#trip-name').fill('Race Mutation Two');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('blocked'));
    releaseHeldSync(); releaseHeldSync = null; announceHeldSync = null;
    await page.waitForTimeout(300);
    assert(await page.locator('#ledger-sync-status').textContent().then(text => text.includes('blocked')), 'old acknowledgement must not hide a newer storage block');
    await page.evaluate(() => { Storage.prototype.setItem = window.__storageSetItemRace; delete window.__storageSetItemRace; });
    await page.reload(); await page.waitForSelector('#home.active');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('midlane_nyc_trips_v2')).name === 'Race Mutation Two');
    await page.waitForFunction(() => localStorage.getItem('midlane_nyc_ledger_outbox_v1') === null);
    assert.equal(rooms[0].ledger.name, 'Race Mutation Two', 'bootstrap must promote newer local mirror instead of replaying mutation one');
    await page.locator('[data-open="ledger"]').click(); await page.waitForSelector('#ledger.active');
    await page.evaluate(() => { window.__storageRemoveItem = Storage.prototype.removeItem; Storage.prototype.removeItem = function(key) { if (key === 'midlane_nyc_ledger_outbox_v1') throw new Error('quota'); return window.__storageRemoveItem.call(this, key); }; });
    await page.locator('#trip-name').fill('Ack Clear Blocked Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('blocked'));
    assert.equal(rooms[0].ledger.name, 'Ack Clear Blocked Trip', 'successful cloud ack may update cloud before local clear fails');
    assert(await page.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_ledger_outbox_v1')).entries['ledger-room-1'].pendingPayload.name === 'Ack Clear Blocked Trip'), 'failed ack clear must retain the outbox entry');
    await page.evaluate(() => { Storage.prototype.removeItem = window.__storageRemoveItem; delete window.__storageRemoveItem; });
    await page.locator('#trip-name').fill('Ack Clear Recovered Trip');
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('synced'));
    assert.equal(await page.evaluate(() => localStorage.getItem('midlane_nyc_ledger_outbox_v1')), null, 'next successful ack must clear the retained outbox');
    for (const malformed of ['{not-json', JSON.stringify({ legacy: true }), null]) {
      await page.evaluate(value => { if (value === null) localStorage.removeItem('midlane_nyc_ledger_outbox_v1'); else localStorage.setItem('midlane_nyc_ledger_outbox_v1', value); }, malformed);
      const writesBeforeMalformed = syncWrites;
      await page.reload(); await page.waitForTimeout(700);
      assert.equal(syncWrites, writesBeforeMalformed, 'malformed/legacy/absent outbox must not send a ledger write');
    }
    const writesBeforeEpoch = syncWrites;
    await page.evaluate(() => { const trip = JSON.parse(localStorage.getItem('midlane_nyc_trips_v2')); localStorage.setItem('midlane_nyc_ledger_outbox_v1', JSON.stringify({ version: 1, entries: { 'ledger-room-1': { version: 1, docId: 'ledger-room-1', membershipEpoch: 'epoch-old-test', mutation: 99, pendingPayload: { name: 'Old epoch payload' }, localTrip: trip, dirty: true } } })); });
    await page.reload(); await page.waitForSelector('#home.active');
    await page.waitForTimeout(1500);
    assert.equal(syncWrites, writesBeforeEpoch, 'epoch-mismatched pending payload must never be sent');
    await page.locator('[data-open="ledger"]').click();
    await page.waitForFunction(() => document.querySelector('#ledger-sync-status')?.textContent.includes('blocked'));
    const leavesBeforeBlockedAttempt = leaveActions;
    page.once('dialog', dialog => dialog.accept()); await page.locator('#ledger-leave').click(); await page.waitForTimeout(300);
    assert.equal(leaveActions, leavesBeforeBlockedAttempt, 'blocked ledger must not leave or disband the room');
    assert(rooms.some(room => room.docId === 'ledger-room-1'), 'blocked leave must keep the room locally joined');
    await page.evaluate(() => localStorage.removeItem('midlane_nyc_ledger_outbox_v1'));
    console.log('Ledger UI checks passed.');
  } finally {
    await context.close(); await guestContext.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
