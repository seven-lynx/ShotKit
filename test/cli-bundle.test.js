// Walking-skeleton step 04: the failure and stdout contract, plus the
// clean-PATH bundle check (req-5, req-6, req-8). The bundle test runs the CLI
// in a child whose PATH holds nothing but the system directories: no adb on
// PATH, no global Playwright, no ms-playwright fall-back - exactly the
// release-archive promise on a fresh Windows host.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const ADB = path.join(REPO, 'vendor', 'platform-tools', 'adb.exe');

function connectedSerial() {
  const res = spawnSync(ADB, ['devices'], { encoding: 'utf8', timeout: 15000 });
  if (res.status !== 0) return undefined;
  for (const line of res.stdout.split(/\r?\n/).slice(1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (state === 'device') return serial;
  }
  return undefined;
}

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), 'shotkit-bundle-'));
}

function runCli(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO, env });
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

function startFixtureServer() {
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>bundle fixture</h1></body></html>');
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

function writeJob(dir, job) {
  const file = path.join(dir, 'job.json');
  writeFileSync(file, JSON.stringify(job));
  return file;
}

// --- req-5: every documented run-failure shape ----------------------------

test('req-5: missing storageState file exits 1 with a tool_failed shape, no artifacts claimed', async () => {
  const dir = tmp();
  const job = writeJob(dir, {
    id: 'ghost-state',
    target: 'web',
    mode: 'screenshot',
    url: 'http://127.0.0.1:9/',
    storageState: path.join(dir, 'not-there.json'),
  });
  const res = await runCli(['run', '--job', job, '--out', path.join(dir, 'out'), '--json']);
  assert.equal(res.code, 1);
  const m = JSON.parse(res.stdout);
  assert.equal(m.ok, false);
  assert.deepEqual(Object.keys(m.error).sort(), ['code', 'message', 'target']);
  assert.equal(m.error.code, 'tool_failed');
  assert.equal(m.error.target, 'web');
  assert.deepEqual(m.artifacts, []);
});

test('req-5: the failure manifest on disk is the object on stdout', async () => {
  const dir = tmp();
  const job = writeJob(dir, { id: 'dead', target: 'web', mode: 'screenshot', url: 'http://127.0.0.1:9/' });
  const res = await runCli(['run', '--job', job, '--out', path.join(dir, 'out'), '--json']);
  assert.equal(res.code, 1);
  const onDisk = JSON.parse(readFileSync(path.join(dir, 'out', 'manifest.json'), 'utf8'));
  assert.deepEqual(onDisk, JSON.parse(res.stdout));
  assert.equal(onDisk.error.code, 'target_unreachable');
});

// --- req-6: JSON-only stdout ----------------------------------------------

test('req-6: with --json stdout is exactly one JSON object and logs go to stderr', async () => {
  const server = await startFixtureServer();
  try {
    const dir = tmp();
    const job = writeJob(dir, { id: 'quiet', target: 'web', mode: 'screenshot', url: server.url });
    const res = await runCli(['run', '--job', job, '--out', path.join(dir, 'out'), '--json']);
    assert.equal(res.code, 0, `exit 0 (stderr: ${res.stderr})`);
    const parsed = JSON.parse(res.stdout); // parses ONLY if stdout is one object
    assert.equal(res.stdout.trim().split('\n').length, 1, 'one line, one object');
    assert.equal(parsed.ok, true);
    assert.match(res.stderr, /^shotkit: /m, 'progress lines carry the shotkit prefix on stderr');
    assert.ok(!res.stderr.includes('{'), 'no JSON documents on stderr');
  } finally {
    await server.close();
  }
});

// --- req-8: clean-PATH bundle check ---------------------------------------

// A fresh Windows host: system directories only on PATH. No Android SDK, no
// npm globals, no ms-playwright env. The CLI must still capture both targets.
function cleanEnv() {
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  return {
    SystemRoot: systemRoot,
    windir: systemRoot,
    SYSTEMROOT: systemRoot,
    PATH: `${systemRoot}\\System32;${systemRoot}`,
    TEMP: os.tmpdir(),
    TMP: os.tmpdir(),
    USERPROFILE: process.env.USERPROFILE,
    HOMEDRIVE: process.env.HOMEDRIVE,
    HOMEPATH: process.env.HOMEPATH,
    COMSPEC: `${systemRoot}\\System32\\cmd.exe`,
    PATHEXT: '.COM;.EXE;.BAT;.CMD',
  };
}

test('req-8: web screenshot succeeds with only system directories on PATH', async () => {
  const server = await startFixtureServer();
  try {
    const dir = tmp();
    const job = writeJob(dir, { id: 'clean-web', target: 'web', mode: 'screenshot', url: server.url });
    const res = await runCli(['run', '--job', job, '--out', path.join(dir, 'out'), '--json'], cleanEnv());
    assert.equal(res.code, 0, `exit 0 on a clean PATH (stderr: ${res.stderr})`);
    const m = JSON.parse(res.stdout);
    assert.equal(m.ok, true);
    assert.equal(m.artifacts[0].mime, 'image/png');
    assert.equal(m.tools['playwright-core'], '1.66.1');
    const files = readdirSync(path.join(dir, 'out')).sort();
    assert.deepEqual(files, ['clean-web.png', 'manifest.json']);
  } finally {
    await server.close();
  }
});

test('req-8: android screenshot succeeds with only system directories on PATH', async (t) => {
  const serial = process.env.SHOTKIT_TEST_SERIAL ?? connectedSerial();
  if (!serial && process.env.SHOTKIT_SKIP_DEVICE_TESTS === '1') {
    t.skip('SHOTKIT_SKIP_DEVICE_TESTS=1 and no Android device is attached');
    return;
  }
  assert.ok(serial, 'an Android device must be attached for the clean-PATH android check');
  const dir = tmp();
  const job = writeJob(dir, { id: 'clean-android', target: 'android', mode: 'screenshot', device: serial });
  const res = await runCli(['run', '--job', job, '--out', path.join(dir, 'out'), '--json'], cleanEnv());
  const m = JSON.parse(res.stdout);
  assert.equal(res.code, 0, `exit 0 on a clean PATH (error: ${JSON.stringify(m.error)})`);
  assert.equal(m.ok, true);
  assert.equal(m.artifacts[0].mime, 'image/png');
  assert.equal(m.tools.adb, '1.0.41', 'bundled adb of the pinned version ran');
});
