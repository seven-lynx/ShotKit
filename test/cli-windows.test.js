// Desktop capture step 01: Windows screenshot on the real OS APIs (req-9).
// These tests drive the CLI against the live desktop: the primary monitor via
// EnumDisplayMonitors/BitBlt and a real notepad window via PrintWindow, with
// manifest geometry compared against the same Win32 calls made from the test.
// On a host with no interactive desktop session the live cases skip; the
// usage and failure-shape cases run everywhere.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { pngSize, webmMeta } from '../src/probe/media.js';
import { windowsCapturePath } from '../src/backends/windows.js';
import { desktopSkipReason } from './helpers/desktop.js';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');
const GEOMETRY_FIXTURE = path.join(REPO, 'test', 'fixtures', 'desktop-geometry.ps1');
const RECT_FIXTURE = path.join(REPO, 'test', 'fixtures', 'window-rect.ps1');
const CLOSE_FIXTURE = path.join(REPO, 'test', 'fixtures', 'window-close.ps1');
const MIXED_DPI_ROTATION_FIXTURE = path.join(REPO, 'test', 'fixtures', 'windows-mixed-dpi-rotation.json');
const CAPTURE_SCRIPT = path.join(REPO, 'src', 'backends', 'windows-capture.ps1');

function tmp() {
  return scratchDir('shotkit-win-');
}

function fixture(script, args = []) {
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
    { encoding: 'utf8', timeout: 30000, windowsHide: true },
  );
  assert.equal(res.error, undefined, `powershell spawn failed: ${res.error}`);
  return res;
}

function runCli(args) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 90000,
    windowsHide: true,
  });
  assert.equal(res.error, undefined, `cli spawn failed: ${res.error}`);
  return res;
}

function parseOut(res) {
  assert.doesNotThrow(() => JSON.parse(res.stdout), 'stdout is exactly one JSON object');
  return JSON.parse(res.stdout);
}

function capture(job, dir = tmp()) {
  const jobFile = path.join(dir, 'job.json');
  writeFileSync(jobFile, JSON.stringify(job));
  const outDir = path.join(dir, 'out');
  const t0 = Date.now();
  const res = runCli(['run', '--job', jobFile, '--out', outDir, '--json']);
  return { ...res, elapsed: Date.now() - t0, outDir };
}

function geometry() {
  return JSON.parse(fixture(GEOMETRY_FIXTURE).stdout.trim());
}

function windowRect(titleMatch) {
  return JSON.parse(fixture(RECT_FIXTURE, ['-TitleMatch', titleMatch]).stdout.trim());
}

// Skip the live-desktop cases when the session cannot capture (service
// session, headless CI, disconnected desktop): the contract says nothing
// about those. A live desktop returns no reason, so the assertions below
// still run and a real regression still fails. Probed lazily so importing
// this module runs no process.
let desktopProbe;
let desktopProbed = false;
function liveDesktopReason() {
  if (!desktopProbed) {
    desktopProbed = true;
    try {
      desktopProbe = geometry();
    } catch {
      desktopProbe = undefined;
    }
  }
  return desktopSkipReason(desktopProbe);
}

function skipIfNoDesktop(t) {
  const reason = liveDesktopReason();
  if (!reason) return false;
  t.skip(reason);
  return true;
}

function checkWebmArtifact(manifest, outDir, expectedPath, jobId) {
  assert.equal(manifest.artifacts.length, 1);
  const art = manifest.artifacts[0];
  const abs = path.join(outDir, expectedPath);
  assert.ok(existsSync(abs), 'artifact file exists in the output directory');
  assert.equal(art.path, expectedPath);
  assert.equal(art.kind, 'video');
  assert.equal(art.mime, 'video/webm');
  assert.equal(art.jobId, jobId);
  assert.equal(art.target, 'windows');
  assert.equal(art.tool, 'win32-gdi');
  const buf = readFileSync(abs);
  assert.equal(art.bytes, buf.length);
  assert.equal(art.sha256, createHash('sha256').update(buf).digest('hex'));
  const meta = webmMeta(buf);
  assert.equal(meta.playable, true, 'artifact file is a readable WebM');
  assert.equal(meta.durationMs, art.durationMs, 'manifest duration is the probed WebM duration');
  assert.equal(meta.width, art.width, 'manifest width is the probed WebM width');
  assert.equal(meta.height, art.height, 'manifest height is the probed WebM height');
  // A header-only container is a few hundred bytes; a live clip is larger.
  // Measured on 2026-12-22 with ffmpeg-1013: a mostly white 896x848 notepad
  // window at 1500ms/8fps is 4560 bytes, so 5000 was a flake, not a frame check.
  assert.ok(art.bytes > 1000, 'the WebM carries frames, not an empty container');
  return art;
}

function checkPngArtifact(manifest, outDir, expectedPath, jobId) {
  assert.equal(manifest.artifacts.length, 1);
  const art = manifest.artifacts[0];
  const abs = path.join(outDir, expectedPath);
  assert.ok(existsSync(abs), 'artifact file exists in the output directory');
  assert.equal(art.path, expectedPath);
  assert.equal(art.kind, 'image');
  assert.equal(art.mime, 'image/png');
  assert.equal(art.jobId, jobId);
  const buf = readFileSync(abs);
  assert.equal(art.bytes, buf.length);
  assert.equal(art.sha256, createHash('sha256').update(buf).digest('hex'));
  const size = pngSize(buf);
  assert.ok(size, 'artifact file is a readable PNG');
  assert.equal(art.width, size.width);
  assert.equal(art.height, size.height);
  assert.equal(art.target, 'windows');
  assert.equal(art.tool, 'win32-gdi');
  return art;
}

test('req-9: primary display screenshot matches EnumDisplayMonitors geometry under 30s', (t) => {
  if (skipIfNoDesktop(t)) return;
  const { cx, cy } = geometry();
  const res = capture({ id: 'desk', target: 'windows', mode: 'screenshot', display: 1 });
  assert.equal(res.status, 0, `cli exit 0 (stderr: ${res.stderr})`);
  assert.ok(res.elapsed < 30000, `captured in ${res.elapsed}ms, inside the 30s budget`);
  const manifest = parseOut(res);
  assert.equal(manifest.ok, true);
  const art = checkPngArtifact(manifest, res.outDir, 'desk.png', 'desk');
  assert.equal(art.width, cx, 'PNG width is the primary monitor width the OS reports');
  assert.equal(art.height, cy, 'PNG height is the primary monitor height the OS reports');
  assert.equal(art.display, 1, 'manifest records the monitor index');
  assert.match(manifest.tools.windowsBuild, /^\d+\.\d+\.\d+(\.\d+)?$/);
  assert.equal(manifest.tools['capture-api'], 'user32/gdi32');
  assert.equal(manifest.tools.dpiAwareness, 'per-monitor-v2');
  assert.equal(manifest.tools['capture-path'], 'gdi-bitblt');
  assert.equal(manifest.job.target, 'windows');
});

test('PMv2 declaration precedes every measurement and capture call in the windows script', () => {
  const src = readFileSync(CAPTURE_SCRIPT, 'utf8');
  const declared = src.indexOf('[Native]::DeclareDpiAwareness()');
  const setContext = src.indexOf('SetProcessDpiAwarenessContext(new IntPtr(-4))');
  assert.ok(declared > 0, 'script calls DeclareDpiAwareness');
  assert.ok(setContext > 0, 'declaration uses DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 (-4)');
  for (const marker of ['[Native]::ListMonitors()', '[Native]::ListWindows()', 'New-FrameBitmap -Kind']) {
    const at = src.indexOf(marker);
    assert.ok(at > 0, `script contains ${marker}`);
    assert.ok(declared < at, `PMv2 declaration precedes ${marker}`);
  }
});

test('mixed-DPI/rotation fixture picks the GDI BitBlt fallback and names both constraints', () => {
  const fx = JSON.parse(readFileSync(MIXED_DPI_ROTATION_FIXTURE, 'utf8'));
  const plan = windowsCapturePath(fx.outputs, { processes: fx.processes });
  assert.equal(plan.api, 'gdi-bitblt');
  assert.equal(plan.fallback, true);
  assert.equal(plan.dxgiEligible, false);
  assert.ok(plan.reasons.some((r) => /rotated 90 degrees/.test(r)), `rotation reason: ${plan.reasons}`);
  assert.ok(plan.reasons.some((r) => /mixed DPI across outputs \(96\/144\)/.test(r)), `mixed-DPI reason: ${plan.reasons}`);
});

test('uniform unrotated single-DPI outputs are DXGI-eligible and still select bundled GDI', () => {
  const plan = windowsCapturePath([
    { display: 1, width: 1920, height: 1080, dpi: 96, rotation: 0, primary: true },
  ]);
  assert.equal(plan.dxgiEligible, true);
  assert.equal(plan.api, 'gdi-bitblt');
  assert.equal(plan.fallback, true);
  assert.match(plan.reasons[0], /not bundled/);
});

test('req-9: a second display index captures that monitor, not the primary by default', (t) => {
  if (skipIfNoDesktop(t)) return;
  const { count } = geometry();
  if (count < 2) {
    t.skip(`this test needs at least two monitors; the OS reports ${count}`);
    return;
  }
  const res = capture({ id: 'second', target: 'windows', mode: 'screenshot', display: 2 });
  assert.equal(res.status, 0, `cli exit 0 (stderr: ${res.stderr})`);
  const art = checkPngArtifact(parseOut(res), res.outDir, 'second.png', 'second');
  assert.ok(art.width >= 1 && art.height >= 1, 'the second monitor has a captured area');
  assert.equal(art.display, 2, 'manifest records the second monitor index');
});

test('req-9: window screenshot captures a live notepad window by title match', (t) => {
  if (skipIfNoDesktop(t)) return;
  const tag = `shotkit-win-${process.pid}-${Date.now()}`;
  const file = path.join(os.tmpdir(), `${tag}.txt`);
  writeFileSync(file, 'shotkit window probe');
  const child = spawn('notepad.exe', [file], { detached: true });
  child.unref();
  try {
    // Notepad maps its first window a beat after the process exists; retry the
    // whole capture a few times while it comes up.
    let captured = null;
    for (let attempt = 0; attempt < 6 && !captured; attempt += 1) {
      const res = capture({ id: tag, target: 'windows', mode: 'screenshot', window: tag });
      if (res.status === 0) {
        captured = res;
        break;
      }
      const out = parseOut(res);
      if (out.error?.code !== 'target_unreachable') {
        assert.fail(`unexpected capture failure: exit ${res.status} ${res.stdout.trim() || res.stderr}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
    assert.ok(captured, 'the notepad window became visible and was captured');
    const manifest = parseOut(captured);
    const art = checkPngArtifact(manifest, captured.outDir, `${tag}.png`, tag);
    assert.ok(art.width >= 100 && art.height >= 100, `window has real geometry: ${art.width}x${art.height}`);
    assert.ok(art.bytes > 5000, 'the PNG carries content, not an empty frame');
    const rect = windowRect(tag);
    assert.ok(rect.found, `a visible window title still contains the tag (title: ${rect.title})`);
    assert.ok(rect.title.includes(tag), `the matched window is ours: ${rect.title}`);
    assert.equal(art.width, rect.width, 'captured width equals the live window rect');
    assert.equal(art.height, rect.height, 'captured height equals the live window rect');
    assert.equal(art.window, rect.title, 'manifest records the matched window title');
    assert.match(manifest.tools.windowsBuild, /^\d+\.\d+\.\d+(\.\d+)?$/);
  } finally {
    try { process.kill(child.pid); } catch { /* already gone */ }
    // Win11 notepad.exe is a stub; also reap whatever process really owns the
    // tagged window so a killed run cannot leak desktop windows.
    try { fixture(CLOSE_FIXTURE, ['-TitleMatch', tag]); } catch { /* ignore */ }
    rmSync(file, { force: true });
  }
});

test('req-10: primary display recording writes playable WebM within 2s of requested under 45s', (t) => {
  if (skipIfNoDesktop(t)) return;
  const { cx, cy } = geometry();
  const res = capture({ id: 'recdot', target: 'windows', mode: 'record', display: 1, durationMs: 2000 });
  assert.equal(res.status, 0, `cli exit 0 (stderr: ${res.stderr})`);
  assert.ok(res.elapsed < 45000, `recorded in ${res.elapsed}ms, inside the 45s budget`);
  const manifest = parseOut(res);
  assert.equal(manifest.ok, true);
  const art = checkWebmArtifact(manifest, res.outDir, 'recdot.webm', 'recdot');
  assert.equal(art.width, cx, 'WebM width is the primary monitor width the OS reports');
  assert.equal(art.height, cy, 'WebM height is the primary monitor height the OS reports');
  assert.ok(Math.abs(art.durationMs - 2000) <= 2000, `probed ${art.durationMs}ms within 2s of 2000ms`);
  assert.equal(art.display, 1, 'manifest records the monitor index');
  assert.match(manifest.tools.windowsBuild, /^\d+\.\d+\.\d+(\.\d+)?$/);
  assert.match(manifest.tools.ffmpeg, /^ffmpeg-\d+$/);
});

test('req-10: window recording captures a live notepad window with matched title and geometry', (t) => {
  if (skipIfNoDesktop(t)) return;
  const tag = `shotkit-rec-${process.pid}-${Date.now()}`;
  const file = path.join(os.tmpdir(), `${tag}.txt`);
  writeFileSync(file, 'shotkit recording probe');
  const child = spawn('notepad.exe', [file], { detached: true });
  child.unref();
  try {
    let captured = null;
    for (let attempt = 0; attempt < 6 && !captured; attempt += 1) {
      const res = capture({ id: tag, target: 'windows', mode: 'record', window: tag, durationMs: 1500 });
      if (res.status === 0) {
        captured = res;
        break;
      }
      const out = parseOut(res);
      if (out.error?.code !== 'target_unreachable') {
        assert.fail(`unexpected record failure: exit ${res.status} ${res.stdout.trim() || res.stderr}`);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2000);
    }
    assert.ok(captured, 'the notepad window became visible and was recorded');
    const manifest = parseOut(captured);
    const art = checkWebmArtifact(manifest, captured.outDir, `${tag}.webm`, tag);
    assert.ok(Math.abs(art.durationMs - 1500) <= 2000, `probed ${art.durationMs}ms within 2s of 1500ms`);
    const rect = windowRect(tag);
    assert.ok(rect.found, `a visible window title still contains the tag (title: ${rect.title})`);
    assert.equal(art.width, rect.width, 'recorded width equals the live window rect');
    assert.equal(art.height, rect.height, 'recorded height equals the live window rect');
    assert.equal(art.window, rect.title, 'manifest records the matched window title');
  } finally {
    try { process.kill(child.pid); } catch { /* already gone */ }
    try { fixture(CLOSE_FIXTURE, ['-TitleMatch', tag]); } catch { /* ignore */ }
    rmSync(file, { force: true });
  }
});

test('req-5 shape: a window title that matches nothing exits 1 with target_unreachable', () => {
  const res = capture({
    id: 'ghost',
    target: 'windows',
    mode: 'screenshot',
    window: 'no-such-shotkit-window-9f3c2a',
  });
  assert.equal(res.status, 1, `cli exit 1 (stderr: ${res.stderr})`);
  const out = parseOut(res);
  assert.equal(out.ok, false);
  assert.deepEqual(Object.keys(out.error).sort(), ['code', 'message', 'target']);
  assert.equal(out.error.code, 'target_unreachable');
  assert.equal(out.error.target, 'windows');
  assert.deepEqual(out.artifacts, []);
  const manifestFile = path.join(res.outDir, 'manifest.json');
  assert.ok(existsSync(manifestFile), 'failure manifest written into --out');
  assert.deepEqual(JSON.parse(readFileSync(manifestFile, 'utf8')), out);
});

test('req-5 shape: a display index beyond the attached monitors exits 1 with target_unreachable', () => {
  for (const mode of ['screenshot', 'record']) {
    const job = mode === 'record'
      ? { id: 'far', target: 'windows', mode, display: 99, durationMs: 1000 }
      : { id: 'far', target: 'windows', mode, display: 99 };
    const res = capture(job);
    assert.equal(res.status, 1, `${mode} exits 1`);
    const out = parseOut(res);
    assert.equal(out.error.code, 'target_unreachable');
    assert.equal(out.error.target, 'windows');
    assert.deepEqual(out.artifacts, []);
  }
});
