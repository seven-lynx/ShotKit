// Release-readiness step 08: app icon, ICO sizes, logo sources, and archive inclusion.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { expectedEntries } from '../scripts/release.mjs';
import { ICO_SIZES, PNG_SIZE } from '../scripts/brand.mjs';
import { readZipEntries } from '../scripts/zip.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
const ARCHIVE = path.join(REPO, 'dist', `shotkit-${pkg.version}-windows.zip`);
const ICON = path.join(REPO, 'assets', 'icon', 'shotkit.png');
const ICO = path.join(REPO, 'assets', 'icon', 'shotkit.ico');

function pngSize(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('brand sources exist with the documented palette', () => {
  for (const file of [
    'docs/branding/mark.svg',
    'docs/branding/logo.svg',
    'docs/branding/favicon.svg',
    'docs/branding/README.md',
    'scripts/brand.mjs',
  ]) {
    assert.ok(existsSync(path.join(REPO, file)), `${file} exists`);
  }
  const mark = readFileSync(path.join(REPO, 'docs/branding/mark.svg'), 'utf8');
  assert.match(mark, /<svg[^>]+viewBox="0 0 512 512"/);
  const logo = readFileSync(path.join(REPO, 'docs/branding/logo.svg'), 'utf8');
  assert.match(logo, /<svg[^>]+viewBox="0 0 680 160"/);
  const favicon = readFileSync(path.join(REPO, 'docs/branding/favicon.svg'), 'utf8');
  assert.match(favicon, /viewBox="0 0 32 32"/);
  const readme = readFileSync(path.join(REPO, 'docs/branding/README.md'), 'utf8');
  for (const hex of ['#0F172A', '#F8FAFC', '#22D3EE', '#FBBF24', '#334155']) {
    assert.ok(readme.includes(hex), `brand README names ${hex}`);
  }
  assert.match(readme, /node scripts\/brand\.mjs/);
  assert.match(readme, /wordmark/i);
});

test('the app icon PNG is the expected square size', () => {
  assert.ok(existsSync(ICON), 'assets/icon/shotkit.png exists');
  const png = readFileSync(ICON);
  const size = pngSize(png);
  assert.equal(size.width, PNG_SIZE);
  assert.equal(size.height, PNG_SIZE);
  assert.ok(png.length > 500, 'rendered icon is not empty');
});

test('the ICO lists every size with a valid PNG payload', () => {
  assert.ok(existsSync(ICO), 'assets/icon/shotkit.ico exists');
  const ico = readFileSync(ICO);
  assert.equal(ico.readUInt16LE(0), 0, 'reserved');
  assert.equal(ico.readUInt16LE(2), 1, 'type is icon');
  const count = ico.readUInt16LE(4);
  assert.equal(count, ICO_SIZES.length);
  const seen = [];
  for (let index = 0; index < count; index += 1) {
    const at = 6 + index * 16;
    const width = ico.readUInt8(at) || 256;
    const height = ico.readUInt8(at + 1) || 256;
    const bytes = ico.readUInt32LE(at + 8);
    const offset = ico.readUInt32LE(at + 12);
    assert.equal(width, height);
    assert.equal(ico.readUInt16LE(at + 4), 1, 'planes');
    assert.equal(ico.readUInt16LE(at + 6), 32, '32-bit color');
    const payload = ico.subarray(offset, offset + bytes);
    const size = pngSize(payload);
    assert.equal(size.width, width);
    assert.equal(size.height, height);
    seen.push(width);
  }
  assert.deepEqual(seen.sort((a, b) => a - b), [...ICO_SIZES].sort((a, b) => a - b));
});

test('the release archive carries the icon and branding sources', () => {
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
    const made = spawnSync(process.execPath, ['scripts/release.mjs'], {
      cwd: REPO,
      encoding: 'utf8',
      timeout: 600000,
    });
    assert.equal(made.status, 0, `release build failed: ${made.stderr}`);
  }
  const names = new Set(readZipEntries(ARCHIVE).map((entry) => entry.name));
  const prefix = `shotkit-${pkg.version}/`;
  for (const rel of [
    'assets/icon/shotkit.png',
    'assets/icon/shotkit.ico',
    'docs/branding/mark.svg',
    'docs/branding/logo.svg',
    'docs/branding/favicon.svg',
    'docs/branding/README.md',
  ]) {
    assert.ok(names.has(`${prefix}${rel}`), `archive carries ${rel}`);
  }
});
