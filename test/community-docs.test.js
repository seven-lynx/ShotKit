// Release-readiness step 06: security, contribution, support, and templates.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(path.join(REPO, rel), 'utf8');

test('SECURITY.md names supported versions and the private advisory route', () => {
  const text = read('SECURITY.md');
  assert.match(text, /^# Security policy/m);
  assert.match(text, /Supported versions/);
  assert.match(text, /1\.0\.x/);
  assert.ok(text.includes('https://github.com/seven-lynx/shotkit/security/advisories/new'));
  assert.match(text, /Do not open a public issue/i);
  assert.match(text, /five business days|90 days/);
});

test('CONTRIBUTING.md covers setup, tests, release checks, and commit rules', () => {
  const text = read('CONTRIBUTING.md');
  for (const needle of [
    'Node.js 22',
    'npm install',
    'npm run bundle',
    'npm test',
    'SHOTKIT_SKIP_DEVICE_TESTS=1',
    'Conventional Commits',
    'npm run release',
    'node scripts/notices.mjs --check',
    'node scripts/verify-release.mjs',
    'SECURITY.md',
  ]) {
    assert.ok(text.includes(needle), `CONTRIBUTING mentions ${needle}`);
  }
});

test('SUPPORT.md names the issue tracker and the security route', () => {
  const text = read('SUPPORT.md');
  assert.ok(text.includes('https://github.com/seven-lynx/shotkit/issues'));
  assert.ok(text.includes('SECURITY.md'));
  assert.match(text, /no paid support/i);
});

test('issue templates configure bug, feature, and private security links', () => {
  for (const file of [
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_request.yml',
    '.github/ISSUE_TEMPLATE/config.yml',
  ]) {
    assert.ok(existsSync(path.join(REPO, file)), `${file} exists`);
  }
  const bug = read('.github/ISSUE_TEMPLATE/bug_report.yml');
  assert.match(bug, /^name: Bug report/m);
  assert.match(bug, /^description: /m);
  assert.match(bug, /ShotKit version/);
  assert.match(bug, /Capture target/);
  assert.match(bug, /storageState/);
  assert.match(bug, /^body:/m);
  const feature = read('.github/ISSUE_TEMPLATE/feature_request.yml');
  assert.match(feature, /^name: Feature request/m);
  assert.match(feature, /^body:/m);
  const config = read('.github/ISSUE_TEMPLATE/config.yml');
  assert.match(config, /blank_issues_enabled:\s*false/);
  assert.ok(config.includes('security/advisories/new'));
});

test('pull request template carries the review sections in order', () => {
  const text = read('.github/pull_request_template.md');
  const headings = [...text.matchAll(/^## (.+)$/gm)].map((match) => match[1].trim());
  assert.deepEqual(headings, ['What', 'Why', 'Steps', 'Verification', 'Behavior', 'Docs', 'Refs', 'Ruling']);
});
