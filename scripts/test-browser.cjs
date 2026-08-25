/* Real-browser smoke coverage for the product-spec primary journey and local tools. */
const assert = require('assert');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');

function browserExecutable() {
  const candidates = [
    process.env.PINTU_BROWSER_EXECUTABLE,
    chromium.executablePath(),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  ].filter(Boolean);
  return candidates.find((candidate) => fs.existsSync(candidate));
}

function availablePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

async function waitForServer(url) {
  let lastError;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError || new Error('Pintu test server did not start.');
}

(async () => {
  const port = await availablePort();
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn(process.execPath, ['scripts/serve.cjs'], {
    cwd: root,
    env: {...process.env, PORT: String(port)},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let browser;
  const serverErrors = [];
  server.stderr.on('data', (chunk) => serverErrors.push(String(chunk)));

  try {
    await waitForServer(url);
    const executablePath = browserExecutable();
    if (!executablePath) throw new Error('Chromium is not installed. Run `npx playwright install chromium`.');
    browser = await chromium.launch({headless: true, executablePath});
    const context = await browser.newContext({viewport: {width: 390, height: 844}});
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (error) => pageErrors.push(error));

    // The ranking journey is intentionally usable without third-party map/CDN
    // access, making this smoke test deterministic in offline CI.
    await page.route('https://unpkg.com/**', (route) => route.abort());
    await page.goto(url, {waitUntil: 'domcontentloaded'});
    assert.strictEqual(await page.title(), 'Pintu NYC — Find somewhere fair.');
    assert(await page.getByRole('heading', {name: 'Find somewhere fair.'}).isVisible());

    await page.getByRole('button', {name: 'Use NYC sample'}).click();
    await page.getByRole('button', {name: 'Find fair places'}).click();
    await page.locator('#winner .winner-title strong').waitFor();
    assert.strictEqual(await page.locator('#winner .winner-title strong').textContent(), 'Court Sq-23 St');
    assert.strictEqual(await page.locator('#winner .route-directions').count(), 3);
    for (const link of await page.locator('#winner .route-directions').all()) {
      assert(new URL(await link.getAttribute('href')).searchParams.has('origin'));
    }

    await page.getByRole('tab', {name: 'Fastest overall'}).click();
    assert.strictEqual(await page.locator('#winner .winner-title strong').textContent(), '14 St-Union Sq');
    const originalWinner = await page.locator('#winner .winner-title strong').textContent();
    await page.locator('#alternatives .alternative').first().click();
    assert.notStrictEqual(await page.locator('#winner .winner-title strong').textContent(), originalWinner);
    await page.getByRole('tab', {name: 'Fewest transfers'}).click();
    assert.strictEqual(await page.getByRole('tab', {name: 'Fewest transfers'}).getAttribute('aria-selected'), 'true');

    await page.getByRole('button', {name: 'Tools', exact: true}).click();
    await page.getByRole('button', {name: /Decision spinner/}).click();
    const spinName = page.getByRole('textbox', {name: 'Add a name'});
    await spinName.fill('Alex'); await page.getByRole('button', {name: 'Add', exact: true}).click();
    await spinName.fill('Sam'); await page.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('button', {name: 'Spin', exact: true}).click();
    await page.getByText(/(Alex|Sam) is up!/).waitFor({timeout: 2000});

    await page.getByRole('button', {name: '← Tools'}).click();
    await page.getByRole('button', {name: /Group ledger/}).click();
    const memberName = page.getByRole('textbox', {name: 'Add a person'});
    await memberName.fill('Alex'); await page.getByRole('button', {name: 'Add', exact: true}).click();
    await memberName.fill('Sam'); await page.getByRole('button', {name: 'Add', exact: true}).click();
    await page.getByRole('textbox', {name: 'New expense'}).fill('Dinner');
    await page.getByRole('textbox', {name: '$0.00'}).fill('42.50');
    await page.getByRole('button', {name: 'Add expense'}).click();
    await page.getByText('Sam → Alex $21.25').waitFor();

    assert.deepStrictEqual(pageErrors, [], 'browser journey emitted an uncaught page error');
    await context.close();
    console.log('Pintu browser journey checks passed.');
  } finally {
    if (browser) await browser.close();
    server.kill();
    await new Promise((resolve) => server.once('exit', resolve));
    if (serverErrors.length) process.stderr.write(serverErrors.join(''));
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
