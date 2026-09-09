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
  'test-ledger-ui.cjs',
  'test-poi-category.cjs',
  'test-poi-category-ui.cjs',
  'test-poi-details.cjs',
  'test-poi-ui.cjs',
  'test-spinner-parity.cjs',
  'test-publish-contract.cjs',
  'verify-supabase-vendor.cjs'
];

for (const check of checks) {
  process.stdout.write(`\n== ${check} ==\n`);
  const result = spawnSync(process.execPath, [path.join(__dirname, check)], { cwd: root, stdio: 'inherit', env: process.env });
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
