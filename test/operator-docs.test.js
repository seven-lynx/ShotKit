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
  const notes = read('docs/releases/1.0.0.md');
  assert.match(notes, /\bunsigned\b/i);
  const readme = read('README.md');
  assert.match(readme, /1\.0\.0 archives are unsigned/);
});
