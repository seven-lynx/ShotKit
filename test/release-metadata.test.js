// Release-readiness step 01: version metadata and user-facing release notes.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

test('package metadata is a 1.0.0 release, not a private placeholder', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '1.0.0');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(pkg.private, true, 'release package is no longer private');
  assert.equal(pkg.license, 'MIT');

  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, '1.0.0');
  assert.equal(lock.packages[''].version, '1.0.0');
});

test('CHANGELOG records the 1.0.0 release with user-visible entries', () => {
  assert.ok(existsSync(path.join(REPO, 'CHANGELOG.md')));
  const log = read('CHANGELOG.md');
  assert.match(log, /^# Changelog/m);
  assert.match(log, /^## \[1\.0\.0\] - 2026-12-21$/m);
  assert.match(log, /^### Added$/m);
  for (const needle of [
    'shotkit run',
    'shotkit recipe',
    'shotkit-mcp',
    'action.yml',
    'SHA-256',
    'unsigned',
  ]) {
    assert.ok(log.includes(needle), `CHANGELOG mentions ${needle}`);
  }
});

test('user-facing release notes cover highlights, install, and unsigned status', () => {
  const file = 'docs/releases/1.0.0.md';
  assert.ok(existsSync(path.join(REPO, file)));
  const notes = read(file);
  assert.match(notes, /^# ShotKit 1\.0\.0 release notes/m);
  for (const needle of [
    'Highlights',
    'Install',
    'Node.js 22',
    'unsigned',
    'SHA256SUMS.txt',
    'telemetry',
    'Linux',
    'CHANGELOG.md',
  ]) {
    assert.ok(notes.includes(needle), `release notes mention ${needle}`);
  }
});

test('README names the current release and links the notes and changelog', () => {
  const readme = read('README.md');
  assert.match(readme, /^## Release$/m);
  assert.ok(readme.includes('1.0.0'));
  assert.ok(readme.includes('docs/releases/1.0.0.md'));
  assert.ok(readme.includes('CHANGELOG.md'));
  assert.ok(readme.includes('unsigned'));
});
