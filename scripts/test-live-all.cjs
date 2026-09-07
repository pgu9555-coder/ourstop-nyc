'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('C:/Users/BitAltas/AppData/Local/OpenAI/Codex/runtimes/cua_node/b474a88d5d105afa/bin/node_modules/playwright');

const BASE_URL = process.env.MIDLANE_TEST_URL || 'https://pintu-nyc.vercel.app/';
const reports = [];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = (name, details = {}) => { reports.push({ name, ...details }); console.log(JSON.stringify({ check: name, ...details })); };

async function ready(page) {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try { await page.evaluate(() => window.MidlaneNYCRoom.ensure()); return; } catch (error) { if (attempt === 3) throw error; await sleep(1500 * (attempt + 1)); }
  }
}
async function call(page, action, payload) { return page.evaluate(({ action, payload }) => window.MidlaneNYCRoom.call(action, payload), { action, payload }); }
async function install(page, data, view) {
  await page.evaluate(({ data }) => localStorage.setItem('midlane_nyc_rooms_v1', JSON.stringify({ [data.type || data.toolType || data.room.toolType]: { type: data.type || data.toolType || data.room.toolType, docId: data.docId, room: data.room, viewer: data.viewer, code: data.code } })), { data });
  await page.reload({ waitUntil: 'networkidle' });
  await page.locator(`[data-open="${view}"]`).click();
}
async function roomType(page, data) { return data.type || data.toolType || data.room.toolType; }

async function main() {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const ownerContext = await browser.newContext({ geolocation: { latitude: 40.758, longitude: -73.9855 }, permissions: ['geolocation'] });
  const guestContext = await browser.newContext({ geolocation: { latitude: 40.706, longitude: -74.009 }, permissions: ['geolocation'] });
  const owner = await ownerContext.newPage(); const guest = await guestContext.newPage();
  const errors = [];
  for (const page of [owner, guest]) { page.on('pageerror', error => errors.push(`pageerror: ${error.message}`)); page.on('response', response => { const expectedRouteBlock=response.status()===503&&response.url().includes('/api/routes/compare');if(response.status()>=400&&!response.url().endsWith('/favicon.ico')&&!expectedRouteBlock)errors.push(`http ${response.status()}: ${response.url()}`); }); }
  let midpoint; let ledger;
  try {
    await Promise.all([ready(owner), ready(guest)]);
    assert(await owner.evaluate(() => !!window.L), 'Leaflet failed to load'); record('map library loaded');
    const nearby = await owner.evaluate(async () => (await fetch('/api/places/nearby', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ lat: 40.758, lng: -73.9855, radius: 1400 }) })).json());
    assert(Array.isArray(nearby.elements) && nearby.elements.length > 0, 'nearby proxy returned no places'); record('nearby places proxy', { count: nearby.elements.length });
    const routeResponse = await fetch(`${BASE_URL}api/routes/compare`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ origins: [{ lat: 40.758, lng: -73.9855 }, { lat: 40.706, lng: -74.009 }], candidates: [{ id: 'center', lat: 40.75, lng: -73.99 }] }) });
    const routeBody = await routeResponse.json(); if (routeResponse.status === 503 && routeBody.code === 'ROUTES_NOT_CONFIGURED') record('routes blocked by missing Google Maps key', { status: 503 }); else { assert.equal(routeResponse.status, 200, `unexpected routes status ${routeResponse.status}`); record('live subway and taxi routes'); }

    await owner.locator('[data-open="midpoint"]').click(); await owner.locator('#mid-name').fill('Live Owner'); await owner.locator('#mid-create').click(); await owner.waitForSelector('#mid-room-active:not(.hidden)');
    midpoint = await owner.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_rooms_v1')).midpoint); assert.equal(await roomType(owner, midpoint), 'midpoint');
    await guest.locator('#home-name').fill('Live Guest'); await guest.locator('#home-code').fill(midpoint.code); await guest.locator('#home-join').click(); await guest.waitForSelector('#midpoint.active');
    const midpointGuest = await guest.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_rooms_v1')).midpoint); assert.equal(await roomType(guest, midpointGuest), 'midpoint'); record('same-code midpoint UI routing', { code: midpoint.code });
    await owner.locator('button[aria-label="Use my location for starting point A"]').click(); await owner.waitForFunction(() => document.querySelector('#places input')?.value.startsWith('NYC point near'), null, { timeout: 10000 }); await owner.waitForTimeout(1200); const afterOwnerPoint=await call(guest,'getRoom',{docId:midpointGuest.docId,membershipEpoch:midpointGuest.viewer.membershipEpoch});assert(afterOwnerPoint.room.meetup.people.some(person=>person.address==='NYC point near 40.75800, -73.98550'),'owner point did not reach server');
    try{await guest.waitForFunction(() => [...document.querySelectorAll('#places input')].some(input => input.value.startsWith('NYC point near')) && [...document.querySelectorAll('#places input')].some(input => !input.disabled && !input.value), null, { timeout: 8000 })}catch(error){const values=await guest.locator('#places input').evaluateAll(inputs=>inputs.map(input=>({value:input.value,disabled:input.disabled,uid:input.closest('.place-block')?.dataset.uid||''})));throw new Error(`GUEST_ROOM_RENDER_FAILED: ${JSON.stringify(values)}`)}
    await guest.locator('#places button.locate:not(.hidden)').last().click(); await guest.waitForTimeout(1200); const serverPeople = (await call(guest, 'getRoom', { docId: midpointGuest.docId, membershipEpoch: midpointGuest.viewer.membershipEpoch })).room.meetup.people; assert(serverPeople.some(person => person.address === 'NYC point near 40.70600, -74.00900'), 'guest point did not reach server'); try { await owner.waitForFunction(() => [...document.querySelectorAll('#places input')].filter(input => input.value.startsWith('NYC point near')).length >= 2, null, { timeout: 8000 }); } catch (_) { throw new Error('MIDPOINT_UI_SYNC_FAILED: server has guest point but owner UI did not render it automatically while the owner location input remained focused'); } record('midpoint bidirectional UI point sync');
    await owner.locator('#calculate').click(); await owner.waitForSelector('#decision-list .decision-row', { timeout: 15000 }); await owner.waitForFunction(()=>document.querySelectorAll('#map .leaflet-pane').length>0&&document.querySelector('#map').getBoundingClientRect().height>100); await owner.waitForSelector('#pois .poi'); try{await guest.waitForFunction(()=>document.querySelector('#midpoint.active')&&!document.querySelector('#decision-card').classList.contains('hidden')&&document.querySelectorAll('#decision-list .decision-row').length>0,null,{timeout:8000})}catch(error){const state=await guest.evaluate(()=>({active:[...document.querySelectorAll('.view.active')].map(x=>x.id),decisionClass:document.querySelector('#decision-card')?.className,rows:document.querySelectorAll('#decision-list .decision-row').length,room:JSON.parse(localStorage.getItem('midlane_nyc_rooms_v1')||'{}').midpoint?.room?.meetup?.decision||null}));throw new Error(`DECISION_UI_SYNC_FAILED: ${JSON.stringify(state)}`)} record('midpoint map and nearby place UI');
    await owner.locator('#decision-list .vote-row [data-vote="ok"]').first().click(); await guest.waitForFunction(() => document.querySelector('#decision-list')?.textContent.includes('1 votes'), null, { timeout: 8000 }); await guest.locator('#decision-list .vote-row [data-vote="want"]').first().click(); await owner.waitForFunction(() => document.querySelector('#decision-list')?.textContent.includes('2 votes'), null, { timeout: 8000 }); await owner.locator('#decision-list [data-confirm-id]').first().click(); await owner.waitForFunction(() => document.querySelector('#decision-state')?.textContent === 'CONFIRMED'); await owner.locator('#decision-reopen').click(); await owner.waitForFunction(() => document.querySelector('#decision-state')?.textContent === 'OPEN'); record('UI decision publish, both-side vote, confirm, reopen');
    await owner.locator('#decision-blind').click(); await owner.waitForSelector('#food.active'); await owner.locator('#food-like').click(); await owner.waitForFunction(() => document.querySelector('#food-saved')?.textContent.trim() !== 'No saved places yet.'); record('decision blind box save'); await owner.locator('[data-nav="home"]').click();
    const invite = await guestContext.newPage(); await invite.goto(BASE_URL, { waitUntil: 'networkidle' }); await invite.evaluate(() => localStorage.setItem('midlane_nyc_profile_v1', 'Live Guest')); await invite.goto(`${BASE_URL}?room=${midpoint.code}`, { waitUntil: 'networkidle' }); await invite.waitForTimeout(1800); assert(await invite.locator('#midpoint.active').count(), 'invite did not open midpoint view'); record('invite direct route'); await invite.close();
    await call(guest, 'leave', { docId: midpointGuest.docId, membershipEpoch: midpointGuest.viewer.membershipEpoch });
    const rejoined = await guest.evaluate(code => window.MidlaneNYCRoom.join(code, 'Live Guest Rejoined', 'auto'), midpoint.code); assert.equal(await roomType(guest, rejoined), 'midpoint'); record('leave and rejoin');

    await owner.goto(BASE_URL, { waitUntil: 'networkidle' }); await owner.locator('[data-open="ledger"]').click(); await owner.locator('#ledger-owner-name').fill('Ledger Owner'); await owner.locator('#ledger-create').click(); await owner.waitForSelector('#ledger-room-active:not(.hidden)'); ledger = await owner.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_rooms_v1')).ledger);
    await guest.goto(BASE_URL, { waitUntil: 'networkidle' }); await guest.locator('#home-name').fill('Ledger Guest'); await guest.locator('#home-code').fill(ledger.code); await guest.locator('#home-join').click(); await guest.waitForSelector('#ledger.active'); const ledgerGuest = await guest.evaluate(() => JSON.parse(localStorage.getItem('midlane_nyc_rooms_v1')).ledger); assert.equal(await roomType(guest, ledgerGuest), 'ledger'); record('same-code ledger UI routing', { code: ledger.code });
    await owner.locator('#trip-name').fill('NYC Weekend'); await owner.locator('#member-name').fill('Ledger Owner'); await owner.locator('#add-member').click(); await owner.locator('#member-name').fill('Ledger Guest'); await owner.locator('#add-member').click(); await owner.waitForFunction(() => document.querySelectorAll('#members .member').length === 2); await guest.waitForFunction(() => document.querySelectorAll('#members .member').length === 2, null, { timeout: 8000 });
    await owner.locator('#expense-note').fill('Dinner'); await owner.locator('#expense-amount').fill('10'); await owner.locator('#save-expense').click(); await owner.waitForSelector('#expenses [data-edit]'); await owner.waitForSelector('.settle'); await guest.waitForFunction(() => document.querySelector('#expenses')?.textContent.includes('Dinner'), null, { timeout: 8000 }); assert((await guest.locator('#trip-name').inputValue()) === 'NYC Weekend'); await guest.locator('#trip-name').fill('NYC Weekend Updated'); await owner.waitForFunction(() => document.querySelector('#trip-name')?.value === 'NYC Weekend Updated', null, { timeout: 8000 }); record('ledger bidirectional UI members, name, expense, settlement sync');
    await owner.locator('#expenses [data-edit]').click(); await owner.locator('#expense-note').fill('Dinner edited'); await owner.locator('#expense-amount').fill('15'); await owner.locator('#save-expense').click(); await guest.waitForFunction(() => document.querySelector('#expenses')?.textContent.includes('Dinner edited'), null, { timeout: 8000 }); assert((await guest.locator('.amount').first().textContent()).includes('$15.00')); record('ledger UI edit sync');
    owner.once('dialog', dialog => dialog.accept()); await owner.locator('#expenses [data-exp-del]').click(); await owner.waitForFunction(() => !document.querySelector('#expenses [data-exp-del]')); await guest.waitForFunction(() => !document.querySelector('#expenses [data-exp-del]'), null, { timeout: 8000 }); record('ledger UI delete sync');
    await owner.locator('[data-nav="trips"]').click(); await owner.waitForFunction(() => document.querySelector('#trip-list')?.textContent.includes('NYC Weekend Updated')); record('Trips shows shared ledger');

    await owner.goto(BASE_URL, { waitUntil: 'networkidle' }); await owner.locator('[data-open="spinner"]').click(); assert.equal(await owner.locator('#spin-names .name-chip').count(), 0); assert((await owner.locator('#winner').textContent()).includes('Add two or more')); await owner.locator('#spin-name').fill('A'); await owner.locator('#add-name').click(); await owner.locator('#spin-name').fill('B'); await owner.locator('#add-name').click(); await owner.locator('[data-name-del="0"]').click(); assert.equal(await owner.locator('#spin-names .name-chip').count(), 1); await owner.locator('#spin-name').fill('A'); await owner.locator('#add-name').click(); await owner.locator('#spin').click(); await owner.waitForTimeout(3500); assert((await owner.locator('#winner').textContent()).trim().length > 0); await owner.reload({ waitUntil: 'networkidle' }); await owner.locator('[data-open="spinner"]').click(); assert.equal(await owner.locator('#spin-names .name-chip').count(), 2); record('spinner empty default, add, delete, spin, persistence');
    for (const width of [320, 360, 390, 430, 768]) { await owner.setViewportSize({ width, height: 900 }); const overflow = await owner.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1); assert(!overflow, `horizontal overflow at ${width}`); } record('responsive widths', { widths: [320, 360, 390, 430, 768] });
    assert(errors.length === 0, `console/page errors: ${errors.join(' | ')}`); record('console and page errors', { count: 0 });
    console.log(JSON.stringify({ ok: true, checks: reports.length }));
  } finally {
    try { if (midpoint) await owner.evaluate(docId => window.MidlaneNYCRoom.disband(docId), midpoint.docId); } catch (_) {}
    try { if (ledger) await owner.evaluate(docId => window.MidlaneNYCRoom.disband(docId), ledger.docId); } catch (_) {}
    await ownerContext.close(); await guestContext.close(); await browser.close();
  }
}

main().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
