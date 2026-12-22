#!/usr/bin/env node
// Install the ShotKit release archive for the CI action.
// Resolves an explicit archive URL/path, or the newest release asset that
// matches the runner OS, extracts it into --dest, and reports the directory
// containing src/cli.js through GITHUB_OUTPUT (root=...).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function fail(message) {
  const error = new Error(message);
  error.userFacing = true;
  throw error;
}

export function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) fail(`unexpected argument "${arg}"`);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) fail(`${arg} requires a value`);
    flags[arg.slice(2)] = value;
    i += 1;
  }
  return flags;
}

export function archiveExtension(file) {
  const lower = String(file).toLowerCase();
  if (lower.endsWith('.tar.gz')) return '.tar.gz';
  if (lower.endsWith('.tgz')) return '.tgz';
  if (lower.endsWith('.zip')) return '.zip';
  return '';
}

function platformMatcher(platform) {
  if (platform === 'win32') return /(?:^|[^a-z])(?:win|win32|windows)(?:[^a-z]|$)/i;
  if (platform === 'darwin') return /(?:mac|macos|darwin|osx)/i;
  if (platform === 'linux') return /linux/i;
  return null;
}

/** Pick the release asset for this OS from a GitHub release asset list. */
export function selectAsset(assets, platform = process.platform) {
  const archives = (assets ?? []).filter((asset) => archiveExtension(asset.name) !== '');
  if (archives.length === 0) fail('the release has no .zip, .tar.gz, or .tgz asset');
  const matcher = platformMatcher(platform);
  const matching = matcher === null ? [] : archives.filter((asset) => matcher.test(asset.name));
  if (matching.length > 0) return matching[0];
  if (archives.length === 1) return archives[0];
  fail(
    `no release asset for ${platform}; assets are ${archives.map((asset) => asset.name).join(', ')}`,
  );
}

function headersFor(url, token) {
  const headers = { 'user-agent': 'shotkit-ci-action' };
  if (url.includes('api.github.com') || url.includes('github.com')) {
    headers.accept = 'application/vnd.github+json';
    if (token) headers.authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJson(url, token) {
  const res = await fetch(url, { headers: headersFor(url, token) });
  if (!res.ok) fail(`GET ${url} exited ${res.status} ${res.statusText}`);
  return res.json();
}

async function downloadTo(url, token, destFile) {
  const res = await fetch(url, { headers: headersFor(url, token), redirect: 'follow' });
  if (!res.ok) fail(`GET ${url} exited ${res.status} ${res.statusText}`);
  const body = Buffer.from(await res.arrayBuffer());
  writeFileSync(destFile, body);
  return destFile;
}

function run(command, args) {
  const res = spawnSync(command, args, { encoding: 'utf8' });
  if (res.error) fail(`${command} failed: ${res.error.message}`);
  if (res.status !== 0) {
    fail(`${command} exited ${res.status}: ${(res.stderr || res.stdout || '').trim()}`);
  }
}

function extract(archive, dest) {
  const ext = archiveExtension(archive);
  if (ext === '.tar.gz' || ext === '.tgz') {
    run('tar', ['-xzf', archive, '-C', dest]);
    return;
  }
  if (ext === '.zip') {
    if (process.platform === 'win32') {
      const tar = spawnSync('tar', ['-xf', archive, '-C', dest], { encoding: 'utf8' });
      if (tar.status === 0) return;
      const quote = (value) => `'${String(value).replace(/'/g, "''")}'`;
      run('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory(${quote(archive)}, ${quote(dest)})`,
      ]);
    } else {
      run('unzip', ['-q', '-o', archive, '-d', dest]);
    }
    return;
  }
  fail(`unsupported archive "${archive}"; expected .zip, .tar.gz, or .tgz`);
}

/** The directory inside dir that holds src/cli.js, up to two folder levels deep. */
export function findRoot(dir, depth = 0) {
  if (existsSync(path.join(dir, 'src', 'cli.js'))) return dir;
  if (depth >= 2) return '';
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return '';
  }
  const dirs = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  for (const name of dirs) {
    const found = findRoot(path.join(dir, name), depth + 1);
    if (found !== '') return found;
  }
  return '';
}

export async function resolveArchive(flags, { platform = process.platform, cwd = process.cwd() } = {}) {
  const explicit = flags['archive-url'];
  if (explicit !== undefined && explicit !== '') {
    if (/^https?:\/\//i.test(explicit)) {
      const ext = archiveExtension(new URL(explicit).pathname);
      const temp = path.join(os.tmpdir(), `shotkit-archive-${process.pid}${ext || '.zip'}`);
      await downloadTo(explicit, process.env.GITHUB_TOKEN, temp);
      return temp;
    }
    const local = path.resolve(cwd, explicit);
    if (!existsSync(local) || !statSync(local).isFile()) fail(`archive not found: ${local}`);
    return local;
  }

  const repo = flags.repository || 'seven-lynx/shotkit';
  const version = flags.version || 'latest';
  const token = process.env.GITHUB_TOKEN;
  const releaseUrl =
    version === 'latest'
      ? `https://api.github.com/repos/${repo}/releases/latest`
      : `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(version)}`;
  const release = await fetchJson(releaseUrl, token);
  const asset = selectAsset(release.assets, platform);
  const ext = archiveExtension(asset.name);
  const temp = path.join(os.tmpdir(), `shotkit-archive-${process.pid}${ext}`);
  await downloadTo(asset.browser_download_url, token, temp);
  return temp;
}

export async function install(flags, options = {}) {
  const dest = path.resolve(flags.dest || path.join(os.tmpdir(), 'shotkit-install'));
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  const archive = await resolveArchive(flags, options);
  extract(archive, dest);
  const root = findRoot(dest);
  if (root === '') fail(`archive did not contain src/cli.js under ${dest}`);
  return { root, dest, archive };
}

function appendGitHubOutput(values) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}\n`);
  writeFileSync(file, lines.join(''), { flag: 'a' });
}

async function main() {
  try {
    const flags = parseArgs(process.argv.slice(2));
    const installed = await install(flags);
    appendGitHubOutput({ root: installed.root });
    process.stdout.write(`shotkit installed at ${installed.root}\n`);
  } catch (cause) {
    process.stderr.write(`ci-install: ${cause?.userFacing === true ? cause.message : cause?.stack ?? cause}\n`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
