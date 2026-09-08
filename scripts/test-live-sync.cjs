'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('C:/Users/BitAltas/AppData/Local/OpenAI/Codex/runtimes/cua_node/b474a88d5d105afa/bin/node_modules/playwright');

const BASE_URL = process.env.MIDLANE_TEST_URL || 'https://pintu-nyc.vercel.app/';

async function waitForRoomApi(page) {
  await page.goto(BASE_URL, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.MidlaneNYCRoom && window.MidlaneNYCRoom.state.uid, null, { timeout: 15_000 });
}

async function installRoom(page, data) {
  await page.evaluate((roomData) => {
    localStorage.setItem('midlane_nyc_rooms_v1', JSON.stringify({
      midpoint: {
        type: 'midpoint',
        docId: roomData.docId,
        room: roomData.room,
        viewer: roomData.viewer,
        code: roomData.code,
      },
    }));
  }, data);
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('button', { name: 'Meet in the middle' }).click();
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  });
  const ownerContext = await browser.newContext({
    geolocation: { latitude: 40.7580, longitude: -73.9855 },
    permissions: ['geolocation'],
  });
  const guestContext = await browser.newContext();
  const owner = await ownerContext.newPage();
  const guest = await guestContext.newPage();
  let ownerRoom;
  try {
    await Promise.all([waitForRoomApi(owner), waitForRoomApi(guest)]);
    ownerRoom = await owner.evaluate(() => window.MidlaneNYCRoom.create('midpoint', 'Owner Sync Test'));
    const guestRoom = await guest.evaluate((code) => window.MidlaneNYCRoom.join(code, 'Guest Sync Test', 'auto'), ownerRoom.code);
    await Promise.all([installRoom(owner, ownerRoom), installRoom(guest, guestRoom)]);

    const ownerInput = owner.getByRole('textbox', { name: 'Starting point A' });
    await owner.getByRole('button', { name: 'Use my location for starting point A' }).click();
    await owner.waitForFunction(() => {
      const input = document.querySelector('#places input');
      return input && input.value && input.value !== 'Finding your location…';
    }, null, { timeout: 10_000 });
    const selectedAddress = await ownerInput.inputValue();

    await guest.waitForFunction((expected) => {
      return [...document.querySelectorAll('#places input')].some((input) => input.value === expected);
    }, selectedAddress, { timeout: 4_000 });

    const synced = await guest.locator('#places input').evaluateAll((inputs) => inputs.map((input) => input.value));
    assert(synced.includes(selectedAddress), `guest never received owner point: ${selectedAddress}`);
    console.log(JSON.stringify({ ok: true, code: ownerRoom.code, selectedAddress, synced }));
  } finally {
    if (ownerRoom) {
      try { await owner.evaluate((room) => window.MidlaneNYCRoom.disband(room.docId,room.viewer.membershipEpoch), ownerRoom); } catch (_) {}
    }
    await ownerContext.close();
    await guestContext.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
