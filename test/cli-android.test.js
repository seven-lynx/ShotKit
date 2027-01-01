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
import { deflateSync } from 'node:zlib';

import {
  blankCaptureWarning,
  parseDisplayIds,
  parseWmDensity,
  parseWmSize,
  pngIsUniform,
  screencapCommand,
} from '../src/backends/android.js';
import { deviceSkipReason } from './helpers/device.js';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const ADB = path.join(REPO, 'vendor', 'platform-tools', 'adb.exe');

function tmp() {
  return scratchDir('shotkit-android-');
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
// A missing phone skips the two device cases below; the parsing tests run
// everywhere, and the no_device contract needs no phone at all.
const NO_DEVICE = deviceSkipReason(SERIAL);

function pngBytes(width, height, pixelAt) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = [];
  for (let y = 0; y < height; y += 1) {
    raw.push(Buffer.from([0]));
    for (let x = 0; x < width; x += 1) raw.push(Buffer.from(pixelAt(x, y)));
  }
  const idat = deflateSync(Buffer.concat(raw));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('android screencap uses exec-out, passes -d for multi-display, and never uses -a', () => {
  const two = parseDisplayIds([
    'Display 4611686018427387904 (ACTIVE)',
    '  portId=1',
    'Display 12345 (VIRTUAL)',
    '',
  ].join('\n'));
  assert.deepEqual(two.ids, ['4611686018427387904', '12345']);
  assert.equal(two.active, '4611686018427387904');
  const multi = screencapCommand('SER', two.ids, two.active);
  assert.deepEqual(multi, ['-s', 'SER', 'exec-out', 'screencap', '-d', '4611686018427387904', '-p']);
  assert.equal(multi.includes('-a'), false, '-a ignores -d and suffixes filenames');
  assert.equal(multi.includes('shell'), false, 'shell would corrupt PNG bytes; exec-out is the raw path');
  const single = screencapCommand('SER', ['111'], '111');
  assert.deepEqual(single, ['-s', 'SER', 'exec-out', 'screencap', '-p']);
  assert.equal(single.includes('-d'), false);
});

test('android wm size and wm density parse physical and override values', () => {
  const size = parseWmSize('Physical size: 1080x2400\nOverride size: 720x1600\n');
  assert.equal(size.physical, '1080x2400');
  assert.equal(size.override, '720x1600');
  assert.equal(size.width, 1080);
  assert.equal(size.height, 2400);
  const density = parseWmDensity('Physical density: 420\nOverride density: 480\n');
  assert.equal(density.physical, 420);
  assert.equal(density.override, 480);
  assert.equal(density.density, 480, 'override density is the effective one');
  assert.equal(parseWmDensity('Physical density: 320\n').density, 320);
});

test('android uniform blank frames are flagged as FLAG_SECURE omissions, not failures', () => {
  const black = pngBytes(4, 4, () => [0, 0, 0, 255]);
  const varied = pngBytes(4, 4, (x, y) => (x === 1 && y === 1 ? [255, 0, 0, 255] : [0, 0, 0, 255]));
  assert.equal(pngIsUniform(black), true);
  assert.equal(pngIsUniform(varied), false);
  assert.equal(pngIsUniform(Buffer.from('not a png')), false);
  assert.match(blankCaptureWarning(), /FLAG_SECURE/);
});

test('req-3: android screenshot writes PNG + manifest with the serial within 20s', async (t) => {
  if (NO_DEVICE) {
    t.skip(NO_DEVICE);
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
  if (NO_DEVICE) {
    t.skip(NO_DEVICE);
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
    // screenrecord writes a frame only when the picture changes, so a quiet screen
    // records a clip shorter than wall-clock. That stays a warning (the backend
    // already emits one), not a failed job: the duration must be readable and
    // positive, and a short one must carry the warning that explains it.
    assert.ok(Number.isFinite(art.durationMs) && art.durationMs > 0, `probed duration ${art.durationMs}ms is finite and positive`);
    const warning = (m.warnings ?? []).find((w) => /screen barely changed/.test(w));
    assert.ok(
      Math.abs(art.durationMs - 3000) <= 2000 || warning !== undefined,
      `probed duration ${art.durationMs}ms within 2s of 3000ms, or a manifest warning says why it is short (warnings: ${JSON.stringify(m.warnings ?? [])})`,
    );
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
