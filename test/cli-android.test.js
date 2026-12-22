// Walking-skeleton step 03: bundled adb Android capture on a real device.
// These tests drive the CLI end to end against the attached phone: a PNG
// still within the req-3 budget, an MP4 clip within the req-4 budget, and the
// documented no_device failure for a serial that is not connected.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const ADB = path.join(REPO, 'vendor', 'platform-tools', 'adb.exe');

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), 'shotkit-android-'));
}

function bundledAdb() {
  assert.ok(spawnSync(ADB, ['version']).stdout.includes('Android Debug Bridge'), 'bundled adb must exist (npm run bundle)');
}

function connectedSerial() {
  const res = spawnSync(ADB, ['devices'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(res.status, 0, 'bundled adb devices must answer');
  for (const line of res.stdout.split(/\r?\n/).slice(1)) {
    const [serial, state] = line.trim().split(/\s+/);
    if (state === 'device') return serial;
  }
  return undefined;
}

function startScreenMotion(serial) {
  spawnSync(ADB, ['-s', serial, 'shell', 'input', 'keyevent', '224'], { encoding: 'utf8', timeout: 15000 });
  spawnSync(ADB, ['-s', serial, 'shell', 'am', 'start', '-a', 'android.settings.SETTINGS'], {
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
  let step = 0;
  const timer = setInterval(() => {
    step += 1;
    if (step % 2 === 1) {
      // The capture sends HOME before screenrecord starts; keep bringing
      // Settings back so the swipes below keep redrawing while it records.
      spawnSync(ADB, ['-s', serial, 'shell', 'am', 'start', '-a', 'android.settings.SETTINGS'], {
        encoding: 'utf8',
        timeout: 3000,
        windowsHide: true,
      });
      return;
    }
    const from = step % 2 === 0 ? ['500', '1900'] : ['500', '300'];
    const to = step % 2 === 0 ? ['500', '300'] : ['500', '1900'];
    spawnSync(ADB, ['-s', serial, 'shell', 'input', 'swipe', ...from, ...to, '300'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
  }, 450);
  timer.unref?.();
  return () => clearInterval(timer);
}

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

async function capture(job) {
  const dir = tmp();
  const jobFile = path.join(dir, 'job.json');
  writeFileSync(jobFile, JSON.stringify(job));
  const outDir = path.join(dir, 'out');
  const t0 = Date.now();
  const res = await runCli(['run', '--job', jobFile, '--out', outDir, '--json']);
  const elapsed = Date.now() - t0;
  assert.doesNotThrow(() => JSON.parse(res.stdout), 'stdout is exactly one JSON object');
  return { ...res, elapsed, outDir, manifest: JSON.parse(res.stdout) };
}

bundledAdb();
const SKIP_DEVICE = process.env.SHOTKIT_SKIP_DEVICE_TESTS === '1';
// This host's USB link drops the device briefly now and then; retry the
// presence probe before treating "no device" as a precondition failure.
let SERIAL;
for (let attempt = 0; attempt < 4 && !SERIAL && !SKIP_DEVICE; attempt += 1) {
  SERIAL = process.env.SHOTKIT_TEST_SERIAL ?? connectedSerial();
  if (!SERIAL) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
}
if (!SKIP_DEVICE) {
  assert.ok(SERIAL, `a device must be attached for the android checks (adb devices: none in state "device")`);
}

test('req-3: android screenshot writes PNG + manifest with the serial within 20s', async (t) => {
  if (!SERIAL) {
    t.skip('SHOTKIT_SKIP_DEVICE_TESTS=1 and no Android device is attached');
    return;
  }
  const res = await capture({ id: 'phone', target: 'android', mode: 'screenshot', device: SERIAL });
  assert.equal(res.code, 0, `cli exit 0 (stderr: ${res.stderr})`);
  assert.ok(res.elapsed < 20000, `elapsed ${res.elapsed}ms under the 20s budget`);
  const m = res.manifest;
  assert.equal(m.ok, true);
  assert.equal(m.job.device, SERIAL, 'device serial recorded in the manifest');
  assert.equal(m.artifacts.length, 1);
  const art = m.artifacts[0];
  assert.equal(art.mime, 'image/png');
  assert.equal(art.target, 'android');
  assert.equal(art.kind, 'image');
  assert.ok(art.width > 0 && art.height > 0, 'dimensions probed from the PNG');
  const bytes = readFileSync(path.join(res.outDir, art.path));
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG magic on disk');
  assert.equal(createHash('sha256').update(bytes).digest('hex'), art.sha256);
  assert.equal(m.tools.adb, '1.0.41', 'pinned adb version recorded');
  assert.deepEqual(readdirSync(res.outDir).sort(), ['manifest.json', 'phone.png']);
});

test('req-4: android record writes playable MP4 within 2s of the requested duration under 35s', async (t) => {
  if (!SERIAL) {
    t.skip('SHOTKIT_SKIP_DEVICE_TESTS=1 and no Android device is attached');
    return;
  }
  const stopMotion = startScreenMotion(SERIAL);
  try {
    const res = await capture({ id: 'clip', target: 'android', mode: 'record', device: SERIAL, durationMs: 3000 });
    assert.equal(res.code, 0, `cli exit 0 (stderr: ${res.stderr})`);
    assert.ok(res.elapsed < 35000, `elapsed ${res.elapsed}ms under the 35s budget`);
    const m = res.manifest;
    assert.equal(m.ok, true);
    const art = m.artifacts[0];
    assert.equal(art.mime, 'video/mp4');
    assert.equal(art.kind, 'video');
    assert.ok(Number.isFinite(art.durationMs) && Math.abs(art.durationMs - 3000) <= 2000, `probed duration ${art.durationMs}ms within 2s of 3000ms`);
    assert.ok(art.width > 0 && art.height > 0);
    const head = readFileSync(path.join(res.outDir, art.path)).subarray(4, 8).toString('latin1');
    assert.equal(head, 'ftyp', 'MP4 ftyp magic (playable)');
    assert.deepEqual(readdirSync(res.outDir).sort(), ['clip.mp4', 'manifest.json'], 'no stray files in --out');
    // Nothing left behind on the device.
    const leftover = spawnSync(ADB, ['-s', SERIAL, 'shell', 'ls', '/sdcard/'], { encoding: 'utf8', timeout: 15000 });
    assert.ok(!leftover.stdout.includes('shotkit-'), 'device-side recording removed');
  } finally {
    stopMotion();
  }
});

test('android no_device: an unknown serial exits 1 with the documented shape', async () => {
  const res = await capture({ id: 'ghost', target: 'android', mode: 'screenshot', device: 'NO-SUCH-SERIAL' });
  assert.equal(res.code, 1);
  const m = res.manifest;
  assert.equal(m.ok, false);
  assert.equal(m.error.code, 'no_device');
  assert.equal(m.error.target, 'android');
  assert.match(m.error.message, /NO-SUCH-SERIAL/);
  assert.deepEqual(m.artifacts, []);
});
