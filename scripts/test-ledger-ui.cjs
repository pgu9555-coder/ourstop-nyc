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
      if (holdNextSync) {
        holdNextSync = false;
        if (announceHeldSync) announceHeldSync();
        await new Promise(resolve => { releaseHeldSync = resolve; });
      }
      const room = rooms.find(item => item.docId === payload.docId); const now = Date.now(); const incoming = roomAction._test.normalizeLedger(payload.ledger, now, false); const current = roomAction._test.normalizeLedger(room.ledger, now, true); const merged = roomAction._test.normalizeLedger(roomAction._test.mergeLedgers(incoming, current), now, true); merged.revision = Math.max(now, current.revision, current.updatedAt) + 1; merged.updatedAt = merged.revision; merged.updatedBy = uid; room.ledger = merged; room.name = merged.name || room.name; room.revision += 1; data = { ledger: structuredClone(merged), ...roomData(room, uid) };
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
    const members = rooms[0].ledger.members; const owner = members.find(member => member.name === 'Owner'); const friend = members.find(member => member.name === 'Guest'); assert(owner && friend);
    await page.locator(`[data-split-member="${friend.id}"]`).click(); await page.locator('#expense-note').fill('Dinner'); await page.locator('#expense-amount').fill('24'); await page.locator('#save-expense').click(); await page.waitForTimeout(750);
    assert.equal(rooms[0].ledger.expenses.length, 1); assert.deepStrictEqual(rooms[0].ledger.expenses[0].splitIds, [owner.id]);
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
    console.log('Ledger UI checks passed.');
  } finally {
    await context.close(); await guestContext.close(); await browser.close(); await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
