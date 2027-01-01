// Release-readiness step 02: generated third-party notices and their license check.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { buildNotices, checkNotices, collectNotices, renderNotices } from '../scripts/notices.mjs';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NOTICES = path.join(REPO, 'THIRD_PARTY_NOTICES.md');

function fixtureRoot() {
  const dir = scratchDir('shotkit-notices-');
  const write = (rel, text) => {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  write('package.json', JSON.stringify({ name: 'shotkit', version: '1.0.0' }));
  write('vendor/versions.json', JSON.stringify({
    'playwright-core': '1.66.1',
    chromium: 'chromium-1260',
    chromiumVersion: '161.0.8219.4',
    adb: '1.0.41',
    adbBuild: '37.0.1-15733141',
  }));
  write('vendor/browsers/chromium-1260/chrome-win64/chrome.exe', 'stub');
  write('vendor/browsers/ffmpeg-1013/ffmpeg-win64.exe', 'stub');
  write('vendor/browsers/ffmpeg-1013/COPYING.LGPLv2.1', 'LGPL fixture text');
  write('vendor/platform-tools/adb.exe', 'stub');
  write('vendor/platform-tools/NOTICE.txt', 'Apache NOTICE fixture');
  write('node_modules/playwright-core/package.json', '{}');
  write('node_modules/playwright-core/LICENSE', 'Apache fixture text');
  write('node_modules/playwright-core/NOTICE', 'Playwright NOTICE fixture');
  write('licenses/chromium-LICENSE.txt', 'Chromium fixture text');
  return dir;
}

test('committed THIRD_PARTY_NOTICES.md matches the bundled tools', () => {
  const checked = checkNotices(REPO);
  assert.equal(checked.ok, true, checked.reason);
  const run = spawnSync(process.execPath, ['scripts/notices.mjs', '--check'], {
    cwd: REPO,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /notices: notices are current/);
});

test('the noticed components, pinned versions, and license texts are all present', () => {
  const text = readFileSync(NOTICES, 'utf8');
  for (const needle of [
    'playwright-core',
    '1.66.1',
    'Chromium',
    '161.0.8219.4',
    'chromium-1260',
    'ffmpeg-1013',
    'LGPL-2.1',
    'Android platform-tools',
    '37.0.1-15733141',
    'Apache License 2.0',
    'BSD-3-Clause',
    'vendor/platform-tools/NOTICE.txt',
  ]) {
    assert.ok(text.includes(needle), `notices mention ${needle}`);
  }
});

test('the notices render from the pinned version file and license sources', () => {
  const root = fixtureRoot();
  const text = buildNotices(root);
  assert.ok(text.startsWith('# Third-party notices'));
  assert.ok(text.includes('| playwright-core | 1.66.1 | Apache-2.0 |'));
  assert.ok(text.includes('LGPL fixture text'));
  assert.ok(text.includes('Chromium fixture text'));
  assert.equal(text, buildNotices(root), 'rendering is deterministic');
  assert.ok(renderNotices({
    version: '1.0.0',
    playwright: '9.9.9',
    chromium: 'chromium-1',
    chromiumVersion: '1.0',
    ffmpeg: 'ffmpeg-1',
    adb: '1.0',
    adbBuild: '1',
    licenses: { apache: 'A', playwrightNotice: 'N', chromium: 'C', ffmpeg: 'F' },
  }).includes('9.9.9'));
});

test('a missing notices file or stale notices fails the check', () => {
  const root = fixtureRoot();
  const absent = checkNotices(root);
  assert.equal(absent.ok, false);
  assert.match(absent.reason, /THIRD_PARTY_NOTICES\.md is missing/);

  const text = buildNotices(root);
  writeFileSync(path.join(root, 'THIRD_PARTY_NOTICES.md'), text.replace(/1\.66\.1/g, '0.0.0'));
  const stale = checkNotices(root);
  assert.equal(stale.ok, false);
  assert.match(stale.reason, /stale/);
});

test('deleting a license source makes collection fail with a clear error', () => {
  const root = fixtureRoot();
  rmSync(path.join(root, 'node_modules', 'playwright-core', 'LICENSE'));
  assert.throws(() => collectNotices(root), /third-party notice source missing: node_modules\/playwright-core\/LICENSE/);

  const noAdbNotice = fixtureRoot();
  rmSync(path.join(noAdbNotice, 'vendor', 'platform-tools', 'NOTICE.txt'));
  const checked = checkNotices(noAdbNotice);
  assert.equal(checked.ok, false);
  assert.match(checked.reason, /NOTICE\.txt/);
});
