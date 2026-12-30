// Segment 07: the user guide states the released version and links the release notes.
// The guide drifted from package.json once already (it said 0.0.0, private and
// unreleased, after 1.0.0 shipped), so these assertions read package.json instead of
// pinning the number a second time.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

const pkg = JSON.parse(read('package.json'));
const version = pkg.version;
const guide = read('docs/user-guide.md');

test('package metadata is a released version this test can read', () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.notEqual(pkg.private, true);
});

test('user guide states the package.json version', () => {
  assert.ok(
    guide.includes(`Current version: \`${version}\``),
    `docs/user-guide.md states the current version as ${version}`,
  );
  assert.ok(
    !/private and unreleased/.test(guide),
    'docs/user-guide.md does not call the tool unreleased',
  );
  assert.ok(
    !guide.includes('`0.0.0`'),
    'docs/user-guide.md carries no 0.0.0 version placeholder',
  );
});

test('user guide links the release notes for its version', () => {
  const notes = `docs/releases/${version}.md`;
  assert.ok(existsSync(path.join(REPO, notes)), `${notes} exists`);
  assert.ok(
    guide.includes(notes),
    `docs/user-guide.md links ${notes}`,
  );
});

test('user guide names the release tag and does not claim no tag exists', () => {
  assert.ok(
    guide.includes(`v${version}`),
    `docs/user-guide.md names the v${version} tag`,
  );
  assert.ok(
    !/no release tag/.test(guide),
    'docs/user-guide.md no longer claims there is no release tag',
  );
});

test('proof appendix records the version with evidence a reader can rerun', () => {
  const row = guide
    .split('\n')
    .find((line) => line.startsWith('| Version '));
  assert.ok(row, 'the proof appendix has a version row');
  assert.ok(row.includes(version), `the version row states ${version}`);
  assert.ok(
    row.includes('git tag -l') && row.includes('gh release view'),
    'the version row names the commands that prove the tag and its assets',
  );
});
