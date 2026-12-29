// Release-readiness step 05: CI runs the suite and the release checks, and the
// device-only tests skip only under the documented switch.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CI = path.join(REPO, '.github', 'workflows', 'ci.yml');
const ANDROID = path.join(REPO, 'test', 'cli-android.test.js');
const DEMO = path.join(REPO, 'test', 'cli-demo.test.js');

test('ci.yml is a release-path workflow on windows-latest with Node 22', () => {
  const text = readFileSync(CI, 'utf8');
  assert.match(text, /^name:\s*ci$/m);
  assert.match(text, /^\s*pull_request:/m);
  assert.match(text, /^\s*push:/m);
  assert.match(text, /runs-on:\s*windows-latest/);
  assert.match(text, /uses:\s*actions\/checkout@v4/);
  assert.match(text, /uses:\s*actions\/setup-node@v4/);
  assert.match(text, /node-version:\s*22/);
  assert.match(text, /SHOTKIT_SKIP_DEVICE_TESTS:\s*'1'/);
  assert.doesNotMatch(text, /\t/, 'workflow uses spaces, not tabs');
});

test('ci.yml installs, bundles, builds the archive, and runs tests plus release checks', () => {
  const text = readFileSync(CI, 'utf8');
  for (const command of [
    'npm ci',
    'npm run bundle',
    'npm run release',
    'node scripts/notices.mjs --check',
    'npm test',
    'node scripts/verify-release.mjs',
  ]) {
    assert.ok(text.includes(command), `workflow runs ${command}`);
  }
  const releaseAt = text.indexOf('npm run release');
  const testAt = text.indexOf('npm test');
  assert.ok(releaseAt > 0 && testAt > releaseAt, 'archive is built before the suite uses it');
});

test('device-dependent tests honor SHOTKIT_SKIP_DEVICE_TESTS without weakening the local suite', () => {
  const android = readFileSync(ANDROID, 'utf8');
  assert.match(android, /process\.env\.SHOTKIT_SKIP_DEVICE_TESTS === '1'/);
  assert.match(android, /const NO_DEVICE = deviceSkipReason\(SERIAL\)/);
  assert.match(android, /if \(NO_DEVICE\) \{\s*t\.skip\(NO_DEVICE\)/, 'both device cases skip with the stated reason');
  assert.doesNotMatch(android, /^assert\.ok\(SERIAL/m, 'a missing phone must not fail the file at load');
  const demo = readFileSync(DEMO, 'utf8');
  assert.match(demo, /const skip = deviceSkipReason\(serial\)/);
  assert.match(demo, /if \(skip\) \{\s*t\.skip\(skip\)/);
});

test('the existing badges workflow stays in place', () => {
  const text = readFileSync(path.join(REPO, '.github', 'workflows', 'badges.yml'), 'utf8');
  assert.match(text, /node scripts\/badges\.mjs --check/);
});
