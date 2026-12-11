// Builds Marketplace-submission.zip: the project as it is on disk, minus everything
// .gitignore leaves out (node_modules, .next, uploads), plus the filled-in .env.
// Usage: npm run package
import {execFileSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const OUT = 'Marketplace-submission.zip';
const PREFIX = 'Marketplace/';
const REQUIRED = ['README.md', 'scripts/seed.js', '.env', 'package.json', 'package-lock.json', 'docker-compose.yml'];
const ENV_KEYS = [
  'NEXT_PUBLIC_FIREBASE_API_KEY',
  'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
  'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
  'NEXT_PUBLIC_FIREBASE_APP_ID',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'MONGO_URL',
  'ELASTICSEARCH_URL'
];

function fail(message) {
  console.error(`Not packaged: ${message}`);
  process.exit(1);
}

function git(args, env) {
  // stderr is captured, not printed: it only holds line-ending warnings unless git fails,
  // and then it's part of the thrown error.
  return execFileSync('git', args, {
    encoding: 'utf8',
    env: {...process.env, ...env},
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

// File names from the zip's central directory, so the check needs no zip library.
function zipEntries(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0) fail(`${OUT} is not a valid zip file.`);
  const count = buffer.readUInt16LE(end + 10);
  let offset = buffer.readUInt32LE(end + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    names.push(buffer.toString('utf8', offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
  }
  return names;
}

const envSource = ['.env', '.env.local'].find((name) => existsSync(name));
if (!envSource) fail('there is no .env or .env.local. Create one (README step 5) first.');

const envText = readFileSync(envSource, 'utf8');
const empty = ENV_KEYS.filter((key) => {
  const match = envText.match(new RegExp(`^\\s*${key}\\s*=(.*)$`, 'm'));
  return !match || match[1].trim().replace(/^["']|["']$/g, '') === '';
});
if (empty.length > 0) fail(`${envSource} has no value for ${empty.join(', ')}.`);

const untracked = git(['ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean);
if (untracked.length > 0) {
  console.log(`Including ${untracked.length} file(s) not committed yet:\n  ${untracked.join('\n  ')}`);
}

// Stage the working tree into a throwaway index, so the real index, branch and stash are untouched.
const temp = mkdtempSync(join(tmpdir(), 'marketplace-package-'));
try {
  const index = {GIT_INDEX_FILE: join(temp, 'index')};
  git(['add', '--all'], index);
  const tree = git(['write-tree'], index);

  const envCopy = join(temp, '.env');
  copyFileSync(envSource, envCopy);
  git(['archive', '--format=zip', `--prefix=${PREFIX}`, `--add-file=${envCopy}`, '-o', OUT, tree]);
} finally {
  rmSync(temp, {recursive: true, force: true});
}

const names = zipEntries(readFileSync(OUT));
const missing = REQUIRED.filter((name) => !names.includes(PREFIX + name));
const unwanted = names.filter((name) => /(^|\/)(node_modules|\.next)\//.test(name) || name.endsWith('.env.local'));
if (missing.length > 0 || unwanted.length > 0) {
  rmSync(OUT);
  fail(`the zip was missing ${missing.join(', ') || 'nothing'} and had ${unwanted.slice(0, 5).join(', ') || 'nothing unwanted'}.`);
}

const files = names.filter((name) => !name.endsWith('/')).length;
const size = (statSync(OUT).size / 1024).toFixed(0);
console.log(`Wrote ${OUT}: ${files} files, ${size} KB, with ${envSource} as .env and no node_modules.`);
