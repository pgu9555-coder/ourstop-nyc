// Browser smoke test: serves the repo with the production CSP and walks the
// main flows in Chromium. Run: npm run smoke   (needs `playwright` installed;
// in CI: npx playwright install --with-deps chromium)
const assert = require('assert');
const { chromium } = require('playwright');
const { start } = require('../scripts/serve-csp.cjs');

const LOCAL_CONFIG = "window.PINTU_CONFIG={SUPABASE_URL:'',SUPABASE_ANON_KEY:'',CONTACT_EMAIL:'',GOOGLE_PHOTOS:false};";
// Console errors from the network outside our control (tiles, fonts, Overpass,
// Supabase, geocoder) are expected in CI; anything else fails the run.
const KNOWN = /Failed to load resource|net::ERR_|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION|ERR_INTERNET|ERR_TUNNEL|ERR_PROXY|ERR_CERT|Failed to fetch|NetworkError|CORS policy|overpass|nominatim|supabase\.co/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const server = await start(0);
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch();
  const problems = [];
  let step = 'start';
  async function page(local) {
    // Block the service worker so every request is visible to Playwright routes.
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    if (local) await ctx.route('**/js/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: LOCAL_CONFIG }));
    const p = await ctx.newPage();
    p.on('console', (m) => {
      if (m.type() !== 'error') return;
      if (!KNOWN.test(m.text())) problems.push(`[${step}] console: ${m.text().slice(0, 200)}`);
      else if (process.env.SMOKE_VERBOSE) console.log(`     (ignored network error) ${m.text().slice(0, 160)}`);
    });
    p.on('pageerror', (e) => problems.push(`[${step}] page error: ${e.message}`));
    p.on('response', (r) => {
      const u = r.url();
      if (u.startsWith(base) && !u.includes('/api/') && r.status() >= 400) problems.push(`[${step}] ${r.status()} ${u.slice(base.length)}`);
    });
    return p;
  }
  const text = async (p) => (await p.locator('body').innerText()).replace(/\s+/g, ' ');
  const click = async (p, sel, re) => { await p.locator(sel).filter({ hasText: re }).first().click(); };

  try {
    // --- home -----------------------------------------------------------------
    step = 'home';
    const p = await page(false);
    await p.goto(base + '/', { waitUntil: 'load' });
    // Both demo links (hero + "How it works" card) point at #/demo; only one is visible per viewport.
    const demoLink = p.locator('a[href="#/demo"]:visible').first();
    await demoLink.waitFor();
    console.log('ok   home loads');

    // --- demo: spots -> meet -> pick a spot -> match -> plan -> ledger ---------------
    step = 'demo';
    await demoLink.click();
    await p.locator('button, a').filter({ hasText: /Meet here/ }).first().waitFor({ timeout: 15000 });
    const spots = await text(p);
    for (const who of ['Maya', 'Jun', 'Leo']) assert(spots.includes(who), 'demo spots should list ' + who);
    assert.strictEqual(await p.locator('.option').first().locator('.trip-row').count(), 4, 'demo: trip rows for 4 people');
    console.log('ok   #/demo spots: 4 people');
    await click(p, 'button, a', /Meet here/); await sleep(800);
    await click(p, 'a, button', /Pick a place to eat/);
    const yes = p.locator('button[aria-label^="I\'d go"], button[data-act=like], button[data-act=yes]').first();
    await yes.waitFor({ timeout: 15000 });
    await yes.click();
    await p.locator('.match-overlay').waitFor({ timeout: 5000 });
    assert(/It's a match/i.test(await text(p)), 'celebration after YES');
    console.log('ok   YES -> celebration');
    p.once('dialog', (d) => d.accept());
    await click(p, '.match-overlay button', /Go here/);
    await p.locator('.lock-sheet').waitFor({ timeout: 5000 });
    console.log('ok   Go here -> when sheet');
    await click(p, '.lock-sheet button', /Lock in/);
    await p.locator('.ticket').waitFor({ timeout: 5000 });
    await p.locator('button, a').filter({ hasText: /Share the plan/ }).first().waitFor({ timeout: 5000 });
    console.log('ok   Lock in -> plan ticket');
    await click(p, '.ticket-tile', /Split bill/);
    await p.locator('.exp-row').first().waitFor({ timeout: 5000 });
    await sleep(500);
    const expenses = await p.locator('.exp-row').count();
    assert.strictEqual(expenses, 3, 'demo ledger expenses');
    console.log('ok   Split bill (ticket) -> ledger with 3 expenses');
    await p.context().close();

    // --- local mode: create a meetup, add an origin ------------------------------
    step = 'local';
    const q = await page(true);
    await q.context().route('**nominatim**', (r) => r.fulfill({ contentType: 'application/json', body: '[]' }));
    await q.goto(base + '/#/meet', { waitUntil: 'load' });
    await q.getByPlaceholder('Your name').fill('Ada');
    await q.getByRole('button', { name: /Create room/ }).click();
    const input = q.locator('form[data-origin-form] input[name=q]').first();
    await input.waitFor({ timeout: 10000 });
    await input.fill('Myrtle-Wyckoff');
    await sleep(400);
    const pick = q.locator('button[data-act=pick-origin]').first();
    await pick.waitFor({ timeout: 5000 });
    await pick.click();
    // The picked station replaces the typed text (the suggestion list closes).
    await q.waitForFunction(() => {
      const i = document.querySelector('form[data-origin-form] input[name=q]');
      return i && /Myrtle-Wyckoff Avs/.test(i.value) && !document.querySelector('button[data-act=pick-origin]');
    }, null, { timeout: 5000 });
    console.log('ok   local meetup: create room, add origin');
    await q.context().close();
  } catch (e) {
    problems.push(`[${step}] ${e.message.split('\n')[0]}`);
  } finally {
    await browser.close();
    server.close();
  }
  if (problems.length) {
    console.log('\nFAIL smoke\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  console.log('\nsmoke passed');
}
main();
