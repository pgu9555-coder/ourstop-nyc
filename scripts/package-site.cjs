/* Build and package the exact clean Git commit for OpenAI Sites. */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const archive = path.join(root, 'site.tar.gz');
const sitesRoot = path.join(os.homedir(), '.codex', 'plugins', 'cache', 'openai-bundled', 'sites');
const helperCandidates = fs.existsSync(sitesRoot)
  ? fs.readdirSync(sitesRoot).sort().reverse().map((version) => path.join(sitesRoot, version, 'scripts', 'package-site.sh'))
  : [];
const helper = helperCandidates.find((candidate) => fs.existsSync(candidate));
if (!helper) throw new Error('The OpenAI Sites packaging helper was not found.');
const bashCandidates = [
  process.env.PINTU_BASH,
  process.env.MIDLANE_BASH,
  'D:\\Git\\bin\\bash.exe',
  'C:\\Program Files\\Git\\bin\\bash.exe',
].filter(Boolean);
const bash = bashCandidates.find((candidate) => fs.existsSync(candidate));
if (!bash) throw new Error('Git Bash was not found. Set PINTU_BASH to bash.exe.');

function git(args) {
  const safeRoot = root.replace(/\\/g, '/');
  const result = spawnSync('git', ['-c', `safe.directory=${safeRoot}`, ...args], { cwd: root, encoding: 'utf8' });
  if (result.status !== 0) throw new Error((result.stderr || result.stdout).trim());
  return result.stdout.trim();
}

const dirty = git(['status', '--porcelain', '--untracked-files=no']);
if (dirty) throw new Error('Commit tracked changes before packaging the deployment.');
const commitSha = git(['rev-parse', 'HEAD']);
require(path.join(__dirname, 'build-site.cjs'));
fs.writeFileSync(path.join(root, 'dist', '.openai', 'source.json'), `${JSON.stringify({ commit_sha: commitSha })}\n`, 'utf8');

const toMsys = (value) => value.replace(/^([A-Za-z]):/, (_, drive) => `/${drive.toLowerCase()}`).replace(/\\/g, '/');
const quote = (value) => `'${value.replace(/'/g, `'"'"'`)}'`;
// Keep project/archive arguments relative to the already-selected cwd. This
// avoids Git Bash trying to recreate an absolute Windows workspace path when
// the host sandbox only grants the current repository write access.
const archiveName = path.basename(archive);
const command = [quote(toMsys(helper)), quote('.'), quote(archiveName)].join(' ');
const packaged = spawnSync(bash, ['-lc', command], { cwd: root, encoding: 'utf8' });
if (packaged.status !== 0) throw new Error((packaged.stderr || packaged.stdout).trim());

const listing = spawnSync(bash, ['-lc', `tar -tzf ${quote(archiveName)}`], { cwd: root, encoding: 'utf8' });
if (listing.status !== 0) throw new Error((listing.stderr || listing.stdout).trim());
for (const required of ['dist/server/index.js', 'dist/.openai/hosting.json', 'dist/.openai/source.json']) {
  if (!listing.stdout.split(/\r?\n/).includes(required)) throw new Error(`Archive is missing ${required}`);
}

const sha256 = crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
console.log(JSON.stringify({ archive, commit_sha: commitSha, sha256 }, null, 2));
