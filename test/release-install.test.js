// Release-readiness step 04: install, first run with PATH stripped, and
// uninstall from the built release archive, plus the clean-machine adb pin.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  ADB_BUILD,
  ADB_ZIP_SHA256,
  ADB_ZIP_URL,
  verifyAdbZip,
} from '../scripts/bundle.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const ARCHIVE = path.join(REPO, 'dist', `shotkit-${pkg.version}-windows.zip`);

test('the clean-machine adb bundle pin is the pinned build and checksum', () => {
  assert.equal(ADB_BUILD, '37.0.1-15733141');
  assert.equal(ADB_ZIP_URL, 'https://dl.google.com/android/repository/platform-tools_r37.0.1-win.zip');
  assert.match(ADB_ZIP_SHA256, /^[0-9a-f]{64}$/);
  assert.throws(() => verifyAdbZip(Buffer.from('not the pinned zip')), /sha256 mismatch/);
  assert.equal(verifyAdbZip.length, 1);
});

test('the built release archive exists before the install proof', () => {
  if (!existsSync(ARCHIVE)) {
    const made = spawnSync(process.execPath, ['scripts/release.mjs'], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 600000,
    });
    assert.equal(made.status, 0, `release build failed: ${made.stderr}`);
  }
  assert.ok(existsSync(ARCHIVE), `release archive present at ${ARCHIVE}`);
});

test('install, first run with PATH stripped, and uninstall succeed from the archive', () => {
  assert.ok(existsSync(ARCHIVE), 'release archive must exist');
  const res = spawnSync(
    process.execPath,
    ['scripts/verify-release.mjs', '--archive', ARCHIVE],
    { cwd: REPO, encoding: 'utf8', timeout: 120000 },
  );
  assert.equal(res.status, 0, `${res.stderr}\n${res.stdout}`);
  assert.match(res.stdout, /install ok: unpacked into a clean root/);
  assert.match(res.stdout, /capture ok: web first run with PATH stripped -> first-run\.png/);
  assert.match(res.stdout, /uninstall ok: install root removed; caller-owned output and manifest\.json survived/);
  assert.match(res.stdout, /sha256 [0-9a-f]{64}/);
});

test('a missing archive fails the proof with the release instruction', () => {
  const res = spawnSync(
    process.execPath,
    ['scripts/verify-release.mjs', '--archive', path.join(REPO, 'dist', 'missing.zip')],
    { cwd: REPO, encoding: 'utf8', timeout: 30000 },
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /release archive not found/);
});
