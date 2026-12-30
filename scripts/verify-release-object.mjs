#!/usr/bin/env node
// Check the published release object for the version in package.json: the local
// and remote git tag, the GitHub release page, and the two assets
// docs/releases/<version>.md tells a reader to download.
//
// This is the check that fails before the release exists and passes after the
// archive and checksums are attached, so it is the gate for a release step.
// It reads the network through `gh`, so it runs where `gh` is authenticated;
// the offline half (tag + checksums) is proven by scripts/release.mjs and
// test/release-archive.test.js.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The tag name this project gives a version: `1.0.0` becomes `v1.0.0`. */
export function tagFor(version) {
  return `v${version}`;
}

/**
 * The commit a tag names on origin, from `git ls-remote --tags` lines.
 *
 * An annotated tag is listed twice - the tag object, then `refs/tags/<tag>^{}`
 * peeled to the commit - and only the peeled line is comparable with
 * `git rev-parse refs/tags/<tag>^{commit}` locally. A lightweight tag is listed
 * once, and that line is already the commit. Returns `''` when the tag is absent.
 */
export function remoteTagCommit({ tag, lines = [] }) {
  const rows = lines
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const [sha, ref] = line.split(/\s+/);
      return { sha, ref };
    });
  const peeled = rows.find((row) => row.ref === `refs/tags/${tag}^{}`);
  const plain = rows.find((row) => row.ref === `refs/tags/${tag}`);
  return peeled?.sha ?? plain?.sha ?? '';
}

/** The two asset names docs/releases/<version>.md names, in upload order. */
export function assetNames(version) {
  return [`shotkit-${version}-windows.zip`, 'SHA256SUMS.txt'];
}

function sizeOf(file) {
  try {
    return statSync(file).size;
  } catch {
    return null;
  }
}

/**
 * Compare the assets on the release page with the archive this checkout built.
 *
 * `assets` is the array `gh release view --json assets` prints; `expected` is
 * `{ version, sha256, bytes }` where `sha256` and `bytes` may be null when
 * `dist/` has not been built in this clone. Returns `{ ok, reason, lines }`.
 */
export function compareAssets({ assets = [], version, sha256 = null, bytes = null }) {
  const [archiveName, checksumName] = assetNames(version);
  const byName = new Map(assets.map((asset) => [asset.name, asset]));
  const lines = [];

  for (const name of [archiveName, checksumName]) {
    if (!byName.has(name)) {
      return { ok: false, reason: `release page has no ${name}`, lines };
    }
  }

  const archive = byName.get(archiveName);
  const checksums = byName.get(checksumName);
  if (archive.state && archive.state !== 'uploaded') {
    return { ok: false, reason: `${archiveName} is ${archive.state}, not uploaded`, lines };
  }
  if (checksums.state && checksums.state !== 'uploaded') {
    return { ok: false, reason: `${checksumName} is ${checksums.state}, not uploaded`, lines };
  }
  if (!checksums.size) {
    return { ok: false, reason: `${checksumName} is empty`, lines };
  }

  const reported = typeof archive.digest === 'string' && archive.digest.startsWith('sha256:')
    ? archive.digest.slice('sha256:'.length).toLowerCase()
    : null;
  if (reported && sha256) {
    if (reported !== sha256.toLowerCase()) {
      return {
        ok: false,
        reason: `${archiveName} digest ${reported} does not match dist/SHA256SUMS.txt ${sha256}`,
        lines,
      };
    }
    lines.push(`${archiveName} sha256 ${reported}`);
  } else if (reported) {
    lines.push(`${archiveName} sha256 ${reported} (no local dist/SHA256SUMS.txt to compare)`);
  } else if (bytes !== null && archive.size !== bytes) {
    return {
      ok: false,
      reason: `${archiveName} is ${archive.size} bytes, the local build is ${bytes}`,
      lines,
    };
  } else {
    lines.push(`${archiveName} ${archive.size} bytes (this gh reports no digest)`);
  }
  lines.push(`${checksumName} ${checksums.size} bytes`);
  return { ok: true, reason: '', lines };
}

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  }).trim();
}

function localChecksum(version) {
  const file = path.join(ROOT, 'dist', 'SHA256SUMS.txt');
  if (!existsSync(file)) return { sha256: null, bytes: null };
  const line = readFileSync(file, 'utf8').trim().split(/\r?\n/)[0] ?? '';
  const match = /^([0-9a-f]{64}) {2}(shotkit-\d+\.\d+\.\d+-windows\.zip)$/.exec(line);
  if (!match || match[2] !== `shotkit-${version}-windows.zip`) return { sha256: null, bytes: null };
  return {
    sha256: match[1],
    bytes: sizeOf(path.join(ROOT, 'dist', match[2])),
  };
}

function main() {
  const args = process.argv.slice(2);
  for (const arg of args) {
    process.stderr.write(`verify-release-object: unknown argument ${arg}\n`);
    process.exitCode = 2;
    return;
  }

  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = pkg.version;
  const tag = tagFor(version);

  let localSha;
  try {
    // `refs/tags/<tag>` alone is the annotated tag object; the commit is what origin
    // peels to, and the only thing the two sides can be compared on.
    localSha = run('git', ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`]);
  } catch {
    throw new Error(`local tag ${tag} is missing; tag the release commit before publishing`);
  }
  process.stdout.write(`verify-release-object: tag ${tag} -> ${localSha.slice(0, 7)}\n`);

  const remote = run('git', ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`, `refs/tags/${tag}^{}`]);
  const remoteSha = remoteTagCommit({ tag, lines: remote.split(/\r?\n/) });
  if (remoteSha === '') {
    throw new Error(`tag ${tag} is not on origin; push it before publishing`);
  }
  if (remoteSha !== localSha) {
    throw new Error(`origin tag ${tag} is ${remoteSha.slice(0, 7)}, local is ${localSha.slice(0, 7)}`);
  }
  process.stdout.write(`verify-release-object: origin tag ${tag} -> ${remoteSha.slice(0, 7)}\n`);

  let release;
  try {
    release = JSON.parse(
      run('gh', ['release', 'view', tag, '--json', 'tagName,url,isDraft,isPrerelease,publishedAt,assets']),
    );
  } catch (error) {
    const detail = String(error.stderr ?? error.message ?? '').trim().split(/\r?\n/).pop();
    throw new Error(`gh release view ${tag} failed: ${detail || 'no release page'}`);
  }
  if (release.isDraft) throw new Error(`release ${tag} is still a draft`);
  process.stdout.write(
    `verify-release-object: release ${tag} published ${release.publishedAt ?? 'unknown'} ${release.url}\n`,
  );

  const local = localChecksum(version);
  const compared = compareAssets({
    assets: release.assets ?? [],
    version,
    sha256: local.sha256,
    bytes: local.bytes,
  });
  if (!compared.ok) throw new Error(compared.reason);
  for (const line of compared.lines) process.stdout.write(`verify-release-object: ${line}\n`);
  process.stdout.write(`verify-release-object: ok, ${tag} carries the archive and checksums\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`verify-release-object: ${error.message}\n`);
    process.exitCode = 1;
  }
}
