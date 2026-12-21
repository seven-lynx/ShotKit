// Walking-skeleton step 05: one job document, one manifest. The plan's
// acceptance run captures web stills and clips plus android stills and clips
// into a single folder with a single manifest; these tests drive that
// contract end to end (plus the committed demo document's validity).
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

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), 'shotkit-demo-'));
}

function connectedSerial() {
  const res = spawnSync(ADB, ['devices'], { encoding: 'utf8', timeout: 15000 });
  if (res.status !== 0) return undefined;
  for (const line of res.stdout.split(/\r?\n/).slice(1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (state === 'device') return serial;
  }
  return undefined;
}

function runCli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO });
    let stdout = '';
    let stderr = '';
    const killer = setTimeout(() => {
      child.kill();
      reject(new Error(`cli did not exit in 120s\nstderr: ${stderr}`));
    }, 120000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function startFixtureServer() {
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>demo fixture</h1></body></html>');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}/`, close: () => new Promise((r) => srv.close(r)) };
}

test('the committed demo document is a valid multi-job contract', () => {
  const text = readFileSync(path.join(REPO, 'examples', 'demo.jobs.json'), 'utf8');
  // Validate through the shipped parser (import, not reimplementation).
  return import('../src/jobdoc.js').then(({ parseJobDocument }) => {
    const { jobs, multi } = parseJobDocument(text);
    assert.equal(multi, true, 'demo file is a job document');
    assert.equal(jobs.length, 4);
    const kinds = jobs.map((j) => `${j.target}/${j.mode}`).sort();
    assert.deepEqual(kinds, ['android/record', 'android/screenshot', 'web/record', 'web/screenshot']);
    for (const job of jobs.filter((j) => j.mode === 'record')) {
      assert.ok(job.durationMs <= 15000 && job.durationMs >= 100, 'record durations inside the contract');
    }
  });
});

test('one manifest covers a web still and an android still from a multi-job document', async (t) => {
  const server = await startFixtureServer();
  try {
    const serial = connectedSerial();
    if (!serial && process.env.SHOTKIT_SKIP_DEVICE_TESTS === '1') {
      t.skip('SHOTKIT_SKIP_DEVICE_TESTS=1 and no Android device is attached');
      return;
    }
    assert.ok(serial, 'an android device must be attached for the demo contract check');
    const dir = tmp();
    const doc = {
      schemaVersion: 1,
      jobs: [
        { id: 'page-still', target: 'web', mode: 'screenshot', url: server.url, viewport: { width: 900, height: 500 } },
        { id: 'phone-still', target: 'android', mode: 'screenshot', device: serial },
      ],
    };
    const jobFile = path.join(dir, 'jobs.json');
    writeFileSync(jobFile, JSON.stringify(doc));
    const outDir = path.join(dir, 'out');
    const res = await runCli(['run', '--job', jobFile, '--out', outDir, '--json']);
    const m = JSON.parse(res.stdout);
    assert.equal(res.code, 0, `exit 0 (stderr: ${res.stderr}, error: ${JSON.stringify(m.error)})`);
    assert.equal(m.ok, true);
    assert.equal(m.job, undefined, 'multi documents echo jobs, not job');
    assert.equal(m.jobs.length, 2);
    assert.deepEqual(m.jobs.map((j) => j.id), ['page-still', 'phone-still']);
    assert.equal(m.artifacts.length, 2, 'one manifest, both artifacts');
    const byJob = Object.fromEntries(m.artifacts.map((a) => [a.jobId, a]));
    assert.equal(byJob['page-still'].target, 'web');
    assert.equal(byJob['page-still'].mime, 'image/png');
    assert.equal(byJob['page-still'].width, 900);
    assert.equal(byJob['phone-still'].target, 'android');
    assert.equal(byJob['phone-still'].mime, 'image/png');
    assert.match(m.tools['playwright-core'], /\d/, 'web tools recorded');
    assert.equal(m.tools.adb, '1.0.41', 'android tools merged into the same manifest');
    assert.deepEqual(readdirSync(outDir).sort(), ['manifest.json', 'page-still.png', 'phone-still.png']);
    assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8')), m);
  } finally {
    await server.close();
  }
});

test('a failing job in a multi-job document still exits 1 and claims no artifacts', async () => {
  const server = await startFixtureServer();
  try {
    const dir = tmp();
    const doc = {
      schemaVersion: 1,
      jobs: [
        { id: 'fine', target: 'web', mode: 'screenshot', url: server.url },
        { id: 'gone', target: 'android', mode: 'screenshot', device: 'NO-SUCH-SERIAL' },
      ],
    };
    const jobFile = path.join(dir, 'jobs.json');
    writeFileSync(jobFile, JSON.stringify(doc));
    const res = await runCli(['run', '--job', jobFile, '--out', path.join(dir, 'out'), '--json']);
    const m = JSON.parse(res.stdout);
    assert.equal(res.code, 1);
    assert.equal(m.ok, false);
    assert.equal(m.error.code, 'no_device');
    assert.equal(m.error.target, 'android');
    assert.deepEqual(m.artifacts, [], 'no artifacts claimed on failure');
  } finally {
    await server.close();
  }
});

test('multi-job documents reject bad members at usage time (exit 2)', async () => {
  const dir = tmp();
  const doc = { schemaVersion: 1, jobs: [{ target: 'web', mode: 'screenshot', url: 'https://ok.test/' }, { target: 'ios', mode: 'screenshot' }] };
  const jobFile = path.join(dir, 'jobs.json');
  writeFileSync(jobFile, JSON.stringify(doc));
  const res = await runCli(['run', '--job', jobFile, '--out', path.join(dir, 'out'), '--json']);
  assert.equal(res.code, 2);
  assert.equal(JSON.parse(res.stdout).error.code, 'usage');
});
