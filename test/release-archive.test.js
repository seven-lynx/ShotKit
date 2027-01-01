// Release-readiness step 03: the Windows release archive and its checksum.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { expectedEntries } from '../scripts/release.mjs';
import { crc32, readZipEntries, readZipEntry, writeZip } from '../scripts/zip.mjs';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const ARCHIVE = path.join(REPO, 'dist', `shotkit-${pkg.version}-windows.zip`);
const CHECKSUMS = path.join(REPO, 'dist', 'SHA256SUMS.txt');

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function ensureArchive() {
  const wanted = expectedEntries(REPO);
  let fresh = false;
  if (existsSync(ARCHIVE)) {
    try {
      const have = readZipEntries(ARCHIVE).map((entry) => entry.name);
      fresh = have.length === wanted.length && have.every((name, index) => name === wanted[index]);
    } catch {
      fresh = false;
    }
  }
  if (!fresh) {
    const run = spawnSync(process.execPath, ['scripts/release.mjs'], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 600000,
    });
    assert.equal(run.status, 0, `release build failed: ${run.stderr}`);
  }
}

test('zip writer round-trips stored and deflated entries', () => {
  const dir = scratchDir('shotkit-zip-');
  const zip = path.join(dir, 'fixture.zip');
  const text = 'shotkit '.repeat(2000);
  writeZip(zip, [
    { name: 'a/hello.txt', data: Buffer.from(text) },
    { name: 'a/tiny.txt', data: Buffer.from('x') },
  ]);
  const entries = readZipEntries(zip);
  assert.deepEqual(entries.map((entry) => entry.name), ['a/hello.txt', 'a/tiny.txt']);
  assert.equal(entries[0].method, 8, 'repetitive text is deflated');
  assert.equal(entries[1].method, 0, 'tiny text is stored');
  assert.equal(crc32(Buffer.from(text)), entries[0].crc);
  assert.equal(readZipEntry(zip, 'a/hello.txt').toString('utf8'), text);
  assert.equal(readZipEntry(zip, 'a/tiny.txt').toString('utf8'), 'x');
  assert.ok(readFileSync(zip).length > 0);
  writeFileSync(path.join(dir, 'ignored.txt'), '');
});

test('the release archive exists, matches its checksum, and has the expected entries', () => {
  ensureArchive();
  assert.ok(existsSync(ARCHIVE), `archive missing at ${ARCHIVE}`);
  assert.ok(existsSync(CHECKSUMS), 'SHA256SUMS.txt is missing');
  const names = readZipEntries(ARCHIVE).map((entry) => entry.name);
  const expected = expectedEntries(REPO);
  assert.deepEqual(names, expected);
  assert.equal(new Set(names).size, names.length, 'no duplicate zip entries');
  assert.ok(names.every((name) => name.startsWith(`shotkit-${pkg.version}/`)));
  assert.ok(names.every((name) => name.split('/').length >= 2), 'no file sits at the archive root');

  const sums = readFileSync(CHECKSUMS, 'utf8').trim().split(/\r?\n/);
  assert.equal(sums.length, 1);
  const match = /^([0-9a-f]{64}) {2}(shotkit-\d+\.\d+\.\d+-windows\.zip)$/.exec(sums[0]);
  assert.ok(match, `checksum line is well-formed: ${sums[0]}`);
  assert.equal(match[2], path.basename(ARCHIVE));
  assert.equal(match[1], sha256(ARCHIVE), 'checksum in SHA256SUMS.txt matches the archive bytes');
});

test('the archive carries the runtime tree and keeps local or test files out', () => {
  ensureArchive();
  const names = new Set(readZipEntries(ARCHIVE).map((entry) => entry.name));
  const prefix = `shotkit-${pkg.version}/`;
  for (const rel of [
    'src/cli.js',
    'src/recipes.js',
    'src/mcp-server.js',
    'schema/manifest.schema.json',
    'skills/shotkit/SKILL.md',
    'examples/demo.jobs.json',
    'scripts/ci-install.mjs',
    'scripts/ci-run.mjs',
    'node_modules/playwright-core/package.json',
    'vendor/versions.json',
    'vendor/platform-tools/adb.exe',
    'vendor/platform-tools/NOTICE.txt',
    'THIRD_PARTY_NOTICES.md',
    'licenses/chromium-LICENSE.txt',
    'CHANGELOG.md',
    'docs/releases/1.0.1.md',
    'action.yml',
  ]) {
    assert.ok(names.has(`${prefix}${rel}`), `archive carries ${rel}`);
  }
  for (const name of names) {
    assert.doesNotMatch(name, /\/test\//, `test tree excluded: ${name}`);
    assert.doesNotMatch(name, /\/\.rundown\//, `rundown tree excluded: ${name}`);
    assert.doesNotMatch(name, /\/\.github\/skills\//, `guidance tree excluded: ${name}`);
    assert.doesNotMatch(name, /\/\.openclaw\//, `openclaw tree excluded: ${name}`);
    assert.doesNotMatch(name, /\/demo\//, `demo output excluded: ${name}`);
    assert.notEqual(name, `${prefix}docs/plan.md`, 'local plan doc excluded');
  }
});

test('the archive is self-contained: package metadata and pinned versions unpack together', () => {
  ensureArchive();
  const prefix = `shotkit-${pkg.version}/`;
  const packed = JSON.parse(readZipEntry(ARCHIVE, `${prefix}package.json`).toString('utf8'));
  assert.equal(packed.version, pkg.version);
  assert.equal(packed.dependencies['playwright-core'], '1.66.1');
  const versions = JSON.parse(readZipEntry(ARCHIVE, `${prefix}vendor/versions.json`).toString('utf8'));
  assert.equal(versions['playwright-core'], '1.66.1');
  assert.equal(versions.adbBuild, '37.0.1-15733141');
});
