// The published release object: the tag, the page, and the two assets.
import assert from 'node:assert/strict';
import test from 'node:test';

import { assetNames, compareAssets, remoteTagCommit, tagFor } from '../scripts/verify-release-object.mjs';

const SHA = 'd72fa9a54cffa28cf983f06784078579d5f81fdbddcbb593f8961d266ff3f17f';

function asset(name, extra = {}) {
  return { name, size: 1024, state: 'uploaded', ...extra };
}

const both = () => [
  asset('shotkit-1.0.0-windows.zip', { digest: `sha256:${SHA}`, size: 534_000_000 }),
  asset('SHA256SUMS.txt', { digest: 'sha256:00', size: 96 }),
];

test('the tag and asset names follow the declared version', () => {
  assert.equal(tagFor('1.0.0'), 'v1.0.0');
  assert.deepEqual(assetNames('1.0.0'), ['shotkit-1.0.0-windows.zip', 'SHA256SUMS.txt']);
});

test('an annotated tag compares on its peeled commit, not its tag object', () => {
  const tagObject = '1'.repeat(40);
  const commit = '8be33dd'.padEnd(40, '0');
  const lines = [`${tagObject}\trefs/tags/v1.0.0`, `${commit}\trefs/tags/v1.0.0^{}`];
  assert.equal(remoteTagCommit({ tag: 'v1.0.0', lines }), commit);
  assert.equal(remoteTagCommit({ tag: 'v1.0.0', lines: [lines[0]] }), tagObject, 'a lightweight tag is its commit');
  assert.equal(remoteTagCommit({ tag: 'v1.0.0', lines: [] }), '');
  assert.equal(
    remoteTagCommit({ tag: 'v1.0.0', lines: [`${commit}\trefs/tags/v0.9.0`] }),
    '',
    'another tag is not this tag',
  );
});

test('a page with the archive, its matching digest, and the checksums passes', () => {
  const result = compareAssets({ assets: both(), version: '1.0.0', sha256: SHA, bytes: 534_000_000 });
  assert.equal(result.ok, true);
  assert.match(result.lines[0], /^shotkit-1\.0\.0-windows\.zip sha256 d72fa9/);
  assert.match(result.lines[1], /^SHA256SUMS\.txt 96 bytes$/);
});

test('an uppercase digest on the page still matches the checksum file', () => {
  const assets = both();
  assets[0].digest = `sha256:${SHA.toUpperCase()}`;
  assert.equal(compareAssets({ assets, version: '1.0.0', sha256: SHA }).ok, true);
});

test('a page without the archive or the checksums fails and names the missing asset', () => {
  const noArchive = compareAssets({
    assets: [asset('SHA256SUMS.txt', { size: 96 })],
    version: '1.0.0',
    sha256: SHA,
  });
  assert.equal(noArchive.ok, false);
  assert.match(noArchive.reason, /no shotkit-1\.0\.0-windows\.zip/);

  const noChecksums = compareAssets({
    assets: [asset('shotkit-1.0.0-windows.zip', { digest: `sha256:${SHA}` })],
    version: '1.0.0',
    sha256: SHA,
  });
  assert.equal(noChecksums.ok, false);
  assert.match(noChecksums.reason, /no SHA256SUMS\.txt/);
});

test('an archive whose digest disagrees with the local checksums fails', () => {
  const assets = both();
  assets[0].digest = `sha256:${'0'.repeat(64)}`;
  const result = compareAssets({ assets, version: '1.0.0', sha256: SHA });
  assert.equal(result.ok, false);
  assert.match(result.reason, /digest 0{64} does not match/);
});

test('without a local build the size and an absent digest are reported, not hidden', () => {
  const noDigest = both();
  delete noDigest[0].digest;
  const result = compareAssets({ assets: noDigest, version: '1.0.0', sha256: null, bytes: null });
  assert.equal(result.ok, true);
  assert.match(result.lines[0], /bytes \(this gh reports no digest\)$/);
});

test('a stale local build is caught by size when the page reports no digest', () => {
  const noDigest = both();
  delete noDigest[0].digest;
  const result = compareAssets({ assets: noDigest, version: '1.0.0', sha256: null, bytes: 1 });
  assert.equal(result.ok, false);
  assert.match(result.reason, /534000000 bytes, the local build is 1/);
});

test('an empty checksum file or an asset still uploading is refused', () => {
  const emptyChecksums = both();
  emptyChecksums[1].size = 0;
  assert.match(
    compareAssets({ assets: emptyChecksums, version: '1.0.0', sha256: SHA }).reason,
    /SHA256SUMS\.txt is empty/,
  );

  const uploading = both();
  uploading[0].state = 'starter';
  assert.match(
    compareAssets({ assets: uploading, version: '1.0.0', sha256: SHA }).reason,
    /shotkit-1\.0\.0-windows\.zip is starter, not uploaded/,
  );
});
