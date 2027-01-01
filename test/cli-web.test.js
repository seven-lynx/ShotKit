// Walking-skeleton step 02: bundled Playwright Chromium web capture.
// These tests drive the real CLI with the vendored browser and a local HTTP
// server, proving req-1 (screenshot), req-2 (record), and req-7
// (storageState applied without leaking) within the plan's time limits.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const COOKIE_VALUE = 'granted-3f2a9c';

function tmp() {
  return scratchDir('shotkit-web-');
}

// Local fixture server: /page is public; /gated answers only to the fixture
// cookie. Requests (and their cookie headers) are recorded for assertions.
function startServer() {
  const seen = [];
  const srv = createServer((req, res) => {
    seen.push({ url: req.url, cookie: req.headers.cookie ?? '' });
    if (req.url === '/gated') {
      if ((req.headers.cookie ?? '').includes(COOKIE_VALUE)) {
        res.writeHead(200, { 'content-type': 'text/html' });
        res.end('<html><body><h1>session granted</h1></body></html>');
      } else {
        res.writeHead(403, { 'content-type': 'text/html' });
        res.end('<html><body><h1>no session</h1></body></html>');
      }
      return;
    }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>shotkit fixture</h1></body></html>');
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${srv.address().port}`,
        seen,
        close: () => new Promise((r) => srv.close(r)),
      });
    });
  });
}

// The CLI child and the fixture server live in this process: spawning must be
// async or the blocked event loop would starve the server.
function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO });
    let stdout = '';
    let stderr = '';
    const killer = setTimeout(() => {
      child.kill();
      reject(new Error(`cli did not exit in 90s\nstderr: ${stderr}`));
    }, 90000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function capture(server, job, dir = tmp()) {
  const jobFile = path.join(dir, 'job.json');
  writeFileSync(jobFile, JSON.stringify(job));
  const outDir = path.join(dir, 'out');
  const t0 = Date.now();
  const res = await runCli(['run', '--job', jobFile, '--out', outDir, '--json']);
  const elapsed = Date.now() - t0;
  return { ...res, elapsed, outDir };
}

function parseOut(res) {
  assert.doesNotThrow(() => JSON.parse(res.stdout), 'stdout is exactly one JSON object');
  return JSON.parse(res.stdout);
}

test('req-1: web screenshot writes PNG + manifest with sha256, dimensions, target, tool versions under 30s', async () => {
  const server = await startServer();
  try {
    const dir = tmp();
    const res = await capture(server, {
      id: 'home',
      target: 'web',
      mode: 'screenshot',
      url: `${server.url}/page`,
      viewport: { width: 1024, height: 640 },
    }, dir);
    const manifest = parseOut(res);
    assert.equal(res.code, 0, `cli exit 0 (stderr: ${res.stderr})`);
    assert.ok(res.elapsed < 30000, `elapsed ${res.elapsed}ms under the 30s budget`);
    assert.equal(manifest.ok, true);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.error, null);
    assert.equal(manifest.artifacts.length, 1);
    const art = manifest.artifacts[0];
    assert.equal(art.kind, 'image');
    assert.equal(art.mime, 'image/png');
    assert.equal(art.target, 'web');
    assert.equal(art.jobId, 'home');
    assert.equal(art.width, 1024);
    assert.equal(art.height, 640);
    assert.match(art.sha256, /^[0-9a-f]{64}$/);
    assert.match(art.toolVersion, /\d/);
    const bytes = readFileSync(path.join(res.outDir, art.path));
    assert.equal(bytes.length, art.bytes);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), art.sha256, 'sha256 matches the file');
    assert.equal(manifest.tools['playwright-core'], '1.66.1', 'pinned playwright-core recorded');
    assert.match(manifest.tools.chromium, /^chromium-\d+$/, 'pinned chromium revision recorded');
    assert.equal(manifest.job.url, `${server.url}/page`);
    const onDisk = readdirSync(res.outDir).sort();
    assert.deepEqual(onDisk, ['home.png', 'manifest.json'], 'only the PNG and manifest in --out');
    const manifestFile = JSON.parse(readFileSync(path.join(res.outDir, 'manifest.json'), 'utf8'));
    assert.deepEqual(manifestFile, manifest, 'stdout object equals manifest.json');
  } finally {
    await server.close();
  }
});

test('req-2: web record writes playable WebM within 2s of requested duration under 45s', async () => {
  const server = await startServer();
  try {
    const res = await capture(server, {
      id: 'clip',
      target: 'web',
      mode: 'record',
      url: `${server.url}/page`,
      durationMs: 3000,
      viewport: { width: 800, height: 600 },
    });
    const manifest = parseOut(res);
    assert.equal(res.code, 0, `cli exit 0 (stderr: ${res.stderr})`);
    assert.ok(res.elapsed < 45000, `elapsed ${res.elapsed}ms under the 45s budget`);
    assert.equal(manifest.ok, true);
    assert.equal(manifest.artifacts.length, 1);
    const art = manifest.artifacts[0];
    assert.equal(art.mime, 'video/webm');
    assert.equal(art.kind, 'video');
    assert.ok(Math.abs(art.durationMs - 3000) <= 2000, `duration ${art.durationMs}ms within 2s of 3000ms`);
    assert.equal(art.width, 800);
    assert.equal(art.height, 600);
    const head = readFileSync(path.join(res.outDir, art.path)).subarray(0, 4);
    assert.equal(head.readUInt32BE(0), 0x1a45dfa3, 'file starts with the EBML magic (playable)');
    assert.deepEqual(readdirSync(res.outDir).sort(), ['clip.webm', 'manifest.json'], 'no stray video dir in --out');
  } finally {
    await server.close();
  }
});

test('req-5 boundary: an unreachable web target exits 1 with the documented shape', async () => {
  // Port 9 (discard) on loopback: nothing is listening there.
  const res = await capture(null, {
    id: 'dead',
    target: 'web',
    mode: 'screenshot',
    url: 'http://127.0.0.1:9/page',
  });
  const manifest = parseOut(res);
  assert.equal(res.code, 1);
  assert.equal(manifest.ok, false);
  assert.equal(manifest.error.code, 'target_unreachable');
  assert.equal(manifest.error.target, 'web');
  assert.deepEqual(manifest.artifacts, [], 'failure claims no artifacts');
});

test('req-7: storageState drives a session-gated capture and leaks nothing', async () => {
  const server = await startServer();
  try {
    const dir = tmp();
    const stateFile = path.join(dir, 'state.json');
    // A Playwright storage state with the cookie the fixture gate demands.
    writeFileSync(stateFile, JSON.stringify({
      cookies: [{
        name: 'shotkit_session',
        value: COOKIE_VALUE,
        domain: '127.0.0.1',
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: false,
        sameSite: 'Lax',
      }],
      origins: [],
    }));
    const res = await capture(server, {
      id: 'member',
      target: 'web',
      mode: 'screenshot',
      url: `${server.url}/gated`,
      storageState: stateFile,
    }, dir);
    const manifest = parseOut(res);
    assert.equal(res.code, 0, `cli exit 0 (stderr: ${res.stderr})`);
    const gated = server.seen.find((r) => r.url === '/gated');
    assert.ok(gated, 'the gated page was requested');
    assert.match(gated.cookie, new RegExp(COOKIE_VALUE), 'the storageState cookie reached the server');
    // No leak: the state file is not copied into --out, its value and path
    // appear nowhere in the manifest or stdout, and the PNG is not it.
    const files = readdirSync(res.outDir);
    assert.ok(!files.includes('state.json'), 'state file not copied into --out');
    assert.equal(manifest.job.storageState, true, 'manifest records only a boolean for storageState');
    const serializedStdout = res.stdout;
    const serializedManifest = readFileSync(path.join(res.outDir, 'manifest.json'), 'utf8');
    assert.ok(!serializedStdout.includes(COOKIE_VALUE), 'cookie value not in stdout');
    assert.ok(!serializedManifest.includes(COOKIE_VALUE), 'cookie value not in manifest.json');
    assert.ok(!serializedManifest.includes(stateFile), 'state path not in manifest.json');
    for (const f of files.filter((n) => n !== 'manifest.json')) {
      const buf = readFileSync(path.join(res.outDir, f));
      assert.ok(!buf.includes(COOKIE_VALUE), `cookie value not in ${f}`);
    }
  } finally {
    await server.close();
  }
});
