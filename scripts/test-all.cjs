/* Run: npm test */
'use strict';

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const checks = [
  'test-nyc.cjs',
  'test-auth-adapter.cjs',
  'test-auth-ui.cjs',
  'test-address-async.cjs',
  'test-ledger-parity.cjs',
  'test-ledger-ui.cjs',
  'test-poi-category.cjs',
  'test-poi-category-ui.cjs',
  'test-poi-details.cjs',
  'test-poi-ui.cjs',
  'test-spinner-parity.cjs',
  'test-trips-parity.cjs',
  'test-publish-contract.cjs',
  'verify-supabase-vendor.cjs'
];

for (const check of checks) {
  process.stdout.write(`\n== ${check} ==\n`);
  let result = spawnSync(process.execPath, [path.join(__dirname, check)], { cwd: root, stdio: 'inherit', env: process.env });
  // Chromium can occasionally miss the first 2-second fixture window while
  // a previous browser process is shutting down. Retry that read-only check
  // once; a real regression still fails on the second run.
  if (result.status !== 0 && check === 'test-address-async.cjs') {
    process.stdout.write(`\n-- retrying ${check} once after transient browser startup failure --\n`);
    result = spawnSync(process.execPath, [path.join(__dirname, check)], { cwd: root, stdio: 'inherit', env: process.env });
  }
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(`\nFAILED: ${check}\n`);
    process.exit(result.status || 1);
  }
}

process.stdout.write('\n== git diff --check ==\n');
const diff = spawnSync('git', ['diff', '--check'], { cwd: root, stdio: 'inherit', env: process.env });
if (diff.error) throw diff.error;
if (diff.status !== 0) process.exit(diff.status || 1);
process.stdout.write(`\nAll ${checks.length} local checks passed.\n`);
