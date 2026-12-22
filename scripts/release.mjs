#!/usr/bin/env node
// Build the Windows release archive and its checksum file.
// The archive carries the runtime tree under one top-level folder:
// source, schemas, examples, skill, CI helpers, playwright-core, vendor tools,
// licenses, notices, docs, and brand assets. Local-only and test trees stay out.
import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkNotices } from './notices.mjs';
import { writeZip } from './zip.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const TOP_FILES = [
  'action.yml',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'LICENSE',
  'README.md',
  'SECURITY.md',
  'SUPPORT.md',
  'THIRD_PARTY_NOTICES.md',
  'package.json',
  'package-lock.json',
];
const TREES = ['src', 'schema', 'examples', 'skills', 'assets', 'licenses', 'node_modules/playwright-core', 'vendor', 'scripts', 'docs'];
const EXCLUDED = new Set(['docs/plan.md']);

function slash(value) {
  return value.replace(/\\/g, '/');
}

function walk(root, relDir, out) {
  const abs = path.join(root, relDir);
  let entries = [];
  try {
    entries = readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries
    .filter((item) => !item.isSymbolicLink())
    .sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = slash(path.join(relDir, entry.name));
    if (EXCLUDED.has(rel)) continue;
    if (entry.isDirectory()) walk(root, rel, out);
    else if (entry.isFile()) out.push(rel);
  }
}

/** Repository-relative paths that belong in the release archive, sorted. */
export function releaseFiles(root = ROOT) {
  const files = [];
  for (const rel of TOP_FILES) {
    if (existsSync(path.join(root, rel))) files.push(rel);
  }
  for (const tree of TREES) {
    if (existsSync(path.join(root, tree))) walk(root, tree, files);
  }
  return [...new Set(files)].sort((a, b) => a.localeCompare(b));
}

/** Zip entry names (with the top-level folder) the archive should contain. */
export function expectedEntries(root = ROOT) {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  return releaseFiles(root).map((rel) => `shotkit-${pkg.version}/${rel}`);
}

function hashFile(file) {
  const hash = createHash('sha256');
  const fd = openSync(file, 'r');
  const chunk = Buffer.alloc(1024 * 1024);
  try {
    for (;;) {
      const read = readSync(fd, chunk, 0, chunk.length, null);
      if (read === 0) break;
      hash.update(chunk.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

function requireFile(root, rel) {
  if (!existsSync(path.join(root, rel))) {
    throw new Error(`release input missing: ${rel}`);
  }
}

/** Build `dist/shotkit-<version>-windows.zip` and `dist/SHA256SUMS.txt`. */
export function buildRelease({ root = ROOT, outDir = path.join(root, 'dist') } = {}) {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  for (const rel of [
    'src/cli.js',
    'vendor/versions.json',
    'vendor/platform-tools/adb.exe',
    'node_modules/playwright-core/package.json',
  ]) {
    requireFile(root, rel);
  }
  const notices = checkNotices(root);
  if (!notices.ok) throw new Error(`release notices are not current: ${notices.reason}`);

  mkdirSync(outDir, { recursive: true });
  const archiveName = `shotkit-${pkg.version}-windows.zip`;
  const archive = path.join(outDir, archiveName);
  const temp = `${archive}.tmp-${process.pid}`;
  const prefix = `shotkit-${pkg.version}`;
  const files = releaseFiles(root);
  const entries = files.map((rel) => ({
    name: `${prefix}/${rel}`,
    file: path.join(root, rel),
  }));
  writeZip(temp, entries);
  renameSync(temp, archive);

  const sha256 = hashFile(archive);
  const checksumFile = path.join(outDir, 'SHA256SUMS.txt');
  writeFileSync(checksumFile, `${sha256}  ${archiveName}\n`);
  const bytes = statSync(archive).size;
  return {
    archive,
    checksumFile,
    archiveName,
    sha256,
    bytes,
    entries: entries.map((entry) => entry.name),
  };
}

function main() {
  const args = process.argv.slice(2);
  let outDir = path.join(ROOT, 'dist');
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--out') {
      outDir = path.resolve(args[i + 1] ?? '');
      i += 1;
    } else {
      process.stderr.write(`release: unknown argument ${args[i]}\n`);
      process.exitCode = 2;
      return;
    }
  }
  const built = buildRelease({ root: ROOT, outDir });
  process.stdout.write(
    `release: ${built.archive}\n` +
      `release: ${built.entries.length} entries, ${(built.bytes / 1024 / 1024).toFixed(1)} MB\n` +
      `release: sha256 ${built.sha256}\n` +
      `release: checksums ${built.checksumFile}\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`release: ${error.message}\n`);
    process.exitCode = 1;
  }
}
