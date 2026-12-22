#!/usr/bin/env node
// Prove install -> first run -> uninstall from the built release archive.
// Installs the archive into a clean temp root through scripts/ci-install.mjs,
// runs one web screenshot with PATH stripped to system directories, keeps the
// caller-owned output directory, removes the install root, and checks that the
// output survived and the install left nothing beside it.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { install } from './ci-install.mjs';

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function cleanPath() {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return `${root}\\System32;${root}`;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function runCli(args, { cwd, env, timeoutMs = 60000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`first run could not start: ${error.message}`));
    });
    child.once('exit', (status) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`first run did not exit within ${timeoutMs}ms: ${stderr.trim()}`));
      else resolve({ status, stdout, stderr });
    });
  });
}

function startPage() {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<!doctype html><html><body><h1>shotkit release first run</h1></body></html>');
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

/** Run the install, capture, and uninstall proof for one archive. */
export async function verifyRelease({ repo = HERE, archive } = {}) {
  const pkg = JSON.parse(readFileSync(path.join(repo, 'package.json'), 'utf8'));
  const archiveFile = archive ?? path.join(repo, 'dist', `shotkit-${pkg.version}-windows.zip`);
  if (!existsSync(archiveFile)) {
    throw new Error(`release archive not found at ${archiveFile}; run npm run release first`);
  }
  const work = mkdtempSync(path.join(os.tmpdir(), 'shotkit-verify-'));
  const installDest = path.join(work, 'install');
  const outDir = path.join(work, 'out');
  const jobFile = path.join(work, 'job.json');
  const server = await startPage();
  try {
    const installed = await install({ 'archive-url': archiveFile, dest: installDest }, { cwd: repo });
    const cli = path.join(installed.root, 'src', 'cli.js');
    if (!existsSync(cli)) throw new Error(`installed tree has no src/cli.js under ${installed.root}`);
    if (!existsSync(path.join(installed.root, 'vendor', 'versions.json'))) {
      throw new Error('installed tree has no vendor/versions.json');
    }
    writeFileSync(jobFile, JSON.stringify({
      id: 'first-run',
      target: 'web',
      mode: 'screenshot',
      url: server.url,
      viewport: { width: 640, height: 480 },
    }));
    mkdirSync(outDir, { recursive: true });
    const env = { ...process.env, PATH: cleanPath(), Path: cleanPath() };
    delete env.PLAYWRIGHT_BROWSERS_PATH;
    delete env.NODE_PATH;
    const run = await runCli([cli, 'run', '--job', jobFile, '--out', outDir, '--json'], {
      cwd: work,
      env,
      timeoutMs: 60000,
    });
    if (run.status !== 0) {
      const detail = (run.stderr || '').trim();
      const manifestText = (run.stdout || '').trim();
      throw new Error(`first run exited ${run.status}: ${detail}${manifestText ? ` | stdout: ${manifestText}` : ''}`);
    }
    let manifest;
    try {
      manifest = JSON.parse(run.stdout);
    } catch {
      throw new Error('first run stdout was not one JSON manifest');
    }
    if (manifest.ok !== true) throw new Error(`first run manifest not ok: ${JSON.stringify(manifest.error)}`);
    if (!Array.isArray(manifest.artifacts) || manifest.artifacts.length !== 1) {
      throw new Error(`expected one artifact, got ${manifest.artifacts?.length ?? 0}`);
    }
    const artifact = manifest.artifacts[0];
    const png = path.join(outDir, artifact.path);
    if (!existsSync(png)) throw new Error(`artifact missing: ${png}`);
    if (sha256(png) !== artifact.sha256) throw new Error('artifact sha256 does not match the manifest');
    if (!existsSync(path.join(outDir, 'manifest.json'))) throw new Error('manifest.json missing from out');

    // Uninstall: remove only the installed tree; the caller-owned output stays.
    rmSync(installDest, { recursive: true, force: true });
    if (existsSync(installDest)) throw new Error('install directory still exists after uninstall');
    if (!existsSync(png) || !existsSync(path.join(outDir, 'manifest.json'))) {
      throw new Error('caller-owned output did not survive uninstall');
    }
    const leftovers = readdirSync(work).filter((name) => name !== 'out' && name !== 'job.json');
    if (leftovers.length !== 0) {
      throw new Error(`install left files behind in the work root: ${leftovers.join(', ')}`);
    }
    return {
      root: installed.root,
      archive: archiveFile,
      artifact: artifact.path,
      bytes: artifact.bytes,
      sha256: artifact.sha256,
      out: outDir,
      manifest,
    };
  } finally {
    await server.close();
    rmSync(work, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  let archive = '';
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--archive') {
      archive = path.resolve(args[i + 1] ?? '');
      i += 1;
    } else {
      process.stderr.write(`verify-release: unknown argument ${args[i]}\n`);
      process.exitCode = 2;
      return;
    }
  }
  verifyRelease({ repo: HERE, archive: archive === '' ? undefined : archive })
    .then((result) => {
      process.stdout.write(
        `install ok: unpacked into a clean root (${path.relative(os.tmpdir(), result.root)})\n` +
          `capture ok: web first run with PATH stripped -> ${result.artifact} (${result.bytes} bytes, sha256 ${result.sha256})\n` +
          `uninstall ok: install root removed; caller-owned output and manifest.json survived\n`,
      );
    })
    .catch((error) => {
      process.stderr.write(`verify-release: ${error.message}\n`);
      process.exitCode = 1;
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
