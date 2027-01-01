// Release-readiness step 07: privacy, troubleshooting, support, and operations docs.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

test('README has install, privacy, troubleshooting, and support sections', () => {
  const text = read('README.md');
  for (const heading of [
    '## Install and requirements',
    '## Privacy and telemetry',
    '## Troubleshooting',
    '## Support',
  ]) {
    assert.ok(text.includes(heading), `README has ${heading}`);
  }
  for (const needle of [
    'no telemetry',
    'storageState',
    'target URL',
    'SHA256SUMS.txt',
    'Bundled toolchains',
    'tool_failed',
    'no_device',
    'target_unreachable',
    'Exit code 2',
    'docs/operations.md',
    'SUPPORT.md',
    'SECURITY.md',
  ]) {
    assert.ok(text.includes(needle), `README mentions ${needle}`);
  }
});

test('docs/operations.md covers ownership, backup, restore, upgrade, rollback, and error reporting', () => {
  const file = 'docs/operations.md';
  assert.ok(existsSync(path.join(REPO, file)));
  const text = read(file);
  for (const needle of [
    'Data ownership and retention',
    'Backup and restore',
    'sha256',
    'Upgrade',
    'Rollback and withdraw',
    'no earlier tag',
    'previous release archive',
    'Crash and error reporting',
    'no crash reporter',
    'no telemetry',
    'exits `1`',
    'usage errors exit `2`',
    'SECURITY.md',
    'SUPPORT.md',
    'verify-release.mjs',
  ]) {
    assert.ok(text.includes(needle), `operations doc mentions ${needle}`);
  }
});

test('release notes and README carry the unsigned release statement', () => {
  const notes = read('docs/releases/1.0.1.md');
  assert.match(notes, /\bunsigned\b/i);
  const readme = read('README.md');
  assert.match(readme, /1\.0\.1 archives are unsigned/);
});

// Segment 15 step 07: no document named an audience, a channel, a date, the assets, a
// success measure or a rollback for the first release (RR-29, RR-33). `docs/launch.md`
// drafts them; the audience, channel and date are marked for the owner, and every
// asset it lists is a file the tree carries.
test('docs/launch.md drafts the six launch fields and marks the owner fields', () => {
  const file = 'docs/launch.md';
  assert.ok(existsSync(path.join(REPO, file)), `${file} exists`);
  const text = read(file);
  for (const heading of ['## Audience', '## Channel', '## Date', '## Assets', '## Success measure', '## Rollback']) {
    assert.ok(text.includes(heading), `${file} has ${heading}`);
  }
  const ownerMarks = text.match(/\*\*Owner to set:\*\*/g) ?? [];
  assert.ok(ownerMarks.length >= 3, `audience, channel and date are marked for the owner (${ownerMarks.length})`);
  for (const needle of ['Solo developers', 'seven-lynx/shotkit', '2026-12-21', 'Rollback and withdraw', 'no telemetry']) {
    assert.ok(text.includes(needle), `${file} cites ${needle}`);
  }
});

test('every asset docs/launch.md names is a file the tree carries', () => {
  const text = read('docs/launch.md');
  const named = [...text.matchAll(/`(docs\/[A-Za-z0-9._\/-]+\.(?:png|svg))`/g)].map((m) => m[1]);
  assert.ok(named.length >= 3, 'the plan names the brand assets it can use');
  for (const asset of named) {
    if (asset.startsWith('docs/screenshots/')) continue; // listed as owed, not carried
    assert.ok(existsSync(path.join(REPO, asset)), `${asset} exists`);
  }
  // The screenshots are owed, so the plan must say so rather than imply they exist.
  assert.match(text, /docs\/screenshots\/desktop\.png/);
  assert.match(text, /Not in the tree, and named as owed/);
});
