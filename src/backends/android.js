// Android capture on bundled adb: `exec-out screencap -p` for stills (the
// textual shell path corrupts binary PNG bytes), shell screenrecord for short
// clips. Screenshots are raw display pixels, not dp: record `wm size` and
// `wm density` alongside the probed PNG dimensions. When the device reports
// several displays, pass `-d <display-id>` because the first-display default
// is not guaranteed; `-a` ignores `-d` and is never used. FLAG_SECURE windows
// are omitted by the OS, so a uniform blank frame is a warning, not a failure.
// No device helper daemons, no streaming - two commands and a pull, with every
// failure mapped onto the documented exit-1 codes.
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';

import { describeArtifact, jobBaseName } from '../artifact.js';
import { adbExecutable, toolVersions } from '../bundle.js';
import { CaptureError } from '../errors.js';

const REMOTE_DIR = '/sdcard';
const SCREEN_RECORD_MAX_S = 15;

/** Run adb with the bundled binary; returns {status, stdout, stderr}. */
function adb(adbExe, args, opts = {}) {
  return spawnSync(adbExe, args, { encoding: opts.binary ? 'buffer' : 'utf8', timeout: opts.timeout, windowsHide: true });
}

/**
 * Ensure the adb server is up. `start-server` is a no-op when one is running;
 * hosts with flaky USB links restart the daemon often enough that every
 * capture starts through this call.
 */
function ensureServer(adbExe) {
  const res = adb(adbExe, ['start-server'], { timeout: 20000 });
  if (res.status !== 0) {
    throw new CaptureError('tool_failed', `bundled adb failed to start its server: ${res.stderr?.trim() ?? res.status}`, 'android');
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The serial's state from `adb devices`: 'device', 'offline', 'unauthorized', or absent. */
function deviceState(adbExe, serial) {
  const res = adb(adbExe, ['devices'], { timeout: 15000 });
  if (res.status !== 0) {
    throw new CaptureError('tool_failed', `bundled adb failed to list devices: ${res.stderr?.trim() ?? res.status}`, 'android');
  }
  for (const line of String(res.stdout).split(/\r?\n/).slice(1)) {
    const [name, state] = line.trim().split(/\s+/);
    if (name === serial) return state;
  }
  return undefined;
}

function requireDevice(adbExe, serial) {
  let state;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    state = deviceState(adbExe, serial);
    if (state === 'device') return;
    // A dropped USB link shows as absent or offline for a few seconds; the
    // device usually returns on its own, so give it two short waits.
    sleep(2000);
  }
  throw new CaptureError(
    'no_device',
    state === undefined
      ? `device "${serial}" is not connected (adb devices shows no such serial)`
      : `device "${serial}" is present but "${state}", not ready for capture`,
    'android',
  );
}

/**
 * A dozing phone still answers screencap (the always-on image), and this
 * Samsung refuses ALL screencap once `wm dismiss-keyguard` has run, so the
 * product path is deliberately minimal: one WAKEUP, then let the panel
 * settle. Anything beyond that is the device's own lock policy.
 */
function wakeDevice(adbExe, serial) {
  adb(adbExe, ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], { timeout: 10000 });
  // The panel needs a beat to hand over from the always-on display; a
  // screencap fired the instant after WAKEUP can catch a blank frame.
  sleep(700);
}

/**
 * The screen must stay awake for the whole recording or Samsung's sparse
 * encoder writes a near-empty video: hold stayon for the job's duration and
 * restore the device's own sleep policy afterwards.
 */
function withScreenAwake(adbExe, serial, fn) {
  adb(adbExe, ['-s', serial, 'shell', 'cmd', 'power', 'stayon', 'true'], { timeout: 10000 });
  try {
    return fn();
  } finally {
    adb(adbExe, ['-s', serial, 'shell', 'cmd', 'power', 'stayon', 'false'], { timeout: 10000 });
  }
}

function screencapOnce(adbExe, args) {
  try {
    return execFileSync(adbExe, args, {
      encoding: 'buffer',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 15000,
      windowsHide: true,
    });
  } catch (cause) {
    const message = String(cause?.message ?? '');
    if (/not found|no devices|offline/i.test(message)) return null; // transient link drop
    throw new CaptureError('tool_failed', `adb screencap failed: ${cause?.message ?? cause}`, 'android');
  }
}

function isPng(buf) {
  return !!buf && buf.length > 8 && buf.readUInt32BE(1) === 0x504e470d;
}

/** Display ids printed by `dumpsys SurfaceFlinger --display-id`, with the ACTIVE one when marked. */
export function parseDisplayIds(text) {
  const ids = [];
  let active = null;
  const re = /^\s*Display\s+(0x[0-9a-fA-F]+|\d+)(?:\s*\(([^)]*)\))?/gm;
  let match;
  while ((match = re.exec(String(text ?? ''))) !== null) {
    ids.push(match[1]);
    if (active === null && /\bACTIVE\b/i.test(match[2] ?? '')) active = match[1];
  }
  return { ids, active };
}

/**
 * The adb argument list for one still. exec-out is the raw binary path; `-d`
 * is passed whenever the device has several displays so the capture does not
 * rely on the unspecified first-display default. `-a` is never used because
 * it ignores `-d` and suffixes filenames.
 */
export function screencapCommand(serial, displayIds = [], active = null) {
  const args = ['-s', serial, 'exec-out', 'screencap'];
  if (displayIds.length > 1) args.push('-d', active ?? displayIds[0]);
  args.push('-p');
  return args;
}

function deviceDisplays(adbExe, serial) {
  const res = adb(adbExe, ['-s', serial, 'shell', 'dumpsys', 'SurfaceFlinger', '--display-id'], { timeout: 10000 });
  if (res.status !== 0) return { ids: [], active: null };
  return parseDisplayIds(res.stdout);
}

/** `wm size` -> physical/override pixel dimensions. */
export function parseWmSize(text) {
  const raw = String(text ?? '');
  const phys = /Physical size:\s*(\d+)x(\d+)/i.exec(raw);
  const over = /Override size:\s*(\d+)x(\d+)/i.exec(raw);
  return {
    physical: phys ? `${phys[1]}x${phys[2]}` : '',
    override: over ? `${over[1]}x${over[2]}` : '',
    width: phys ? Number(phys[1]) : undefined,
    height: phys ? Number(phys[2]) : undefined,
  };
}

/** `wm density` -> physical/override DPI, with the effective value. */
export function parseWmDensity(text) {
  const raw = String(text ?? '');
  const phys = /Physical density:\s*(\d+)/i.exec(raw);
  const over = /Override density:\s*(\d+)/i.exec(raw);
  return {
    physical: phys ? Number(phys[1]) : undefined,
    override: over ? Number(over[1]) : undefined,
    density: over ? Number(over[1]) : phys ? Number(phys[1]) : undefined,
  };
}

function deviceScreenInfo(adbExe, serial) {
  const size = adb(adbExe, ['-s', serial, 'shell', 'wm', 'size'], { timeout: 10000 });
  const density = adb(adbExe, ['-s', serial, 'shell', 'wm', 'density'], { timeout: 10000 });
  return {
    size: parseWmSize(size.status === 0 ? size.stdout : ''),
    density: parseWmDensity(density.status === 0 ? density.stdout : ''),
  };
}

/**
 * True when every pixel in a PNG is the same: the expected shape of a
 * FLAG_SECURE window, which Android omits from screenshots rather than
 * failing the capture. Supports the 8-bit RGB/RGBA non-interlaced PNGs
 * screencap writes; anything else is not treated as blank.
 */
export function pngIsUniform(buf) {
  if (!isPng(buf)) return false;
  try {
    let off = 8;
    let width = 0;
    let height = 0;
    let bitDepth = 0;
    let colorType = 0;
    let interlace = 0;
    const idat = [];
    while (off + 8 <= buf.length) {
      const len = buf.readUInt32BE(off);
      const type = buf.toString('latin1', off + 4, off + 8);
      const data = buf.subarray(off + 8, off + 8 + len);
      if (type === 'IHDR') {
        width = data.readUInt32BE(0);
        height = data.readUInt32BE(4);
        bitDepth = data[8];
        colorType = data[9];
        interlace = data[12];
      } else if (type === 'IDAT') {
        idat.push(data);
      } else if (type === 'IEND') {
        break;
      }
      off += 12 + len;
    }
    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 0 ? 1 : 0;
    if (width === 0 || height === 0 || bitDepth !== 8 || channels === 0 || interlace !== 0) return false;
    const raw = inflateSync(Buffer.concat(idat));
    const stride = width * channels;
    let prev = Buffer.alloc(stride);
    let first = null;
    let p = 0;
    for (let y = 0; y < height; y += 1) {
      const filter = raw[p];
      p += 1;
      const row = Buffer.from(raw.subarray(p, p + stride));
      p += stride;
      for (let x = 0; x < stride; x += 1) {
        const a = x >= channels ? row[x - channels] : 0;
        const b = prev[x];
        const c = x >= channels ? prev[x - channels] : 0;
        let v = row[x];
        if (filter === 1) v = (v + a) & 0xff;
        else if (filter === 2) v = (v + b) & 0xff;
        else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 0xff;
        }
        row[x] = v;
      }
      if (first === null) {
        first = Buffer.from(row.subarray(0, channels));
      } else {
        for (let x = 0; x < stride; x += channels) {
          for (let ch = 0; ch < channels; ch += 1) {
            if (row[x + ch] !== first[ch]) return false;
          }
        }
      }
      prev = row;
    }
    return true;
  } catch {
    return false;
  }
}

export function blankCaptureWarning() {
  return 'screenshot is a uniform blank image: FLAG_SECURE windows are omitted from Android captures by design (absent content is expected, not a failure)';
}

function screenshot(adbExe, serial, job, outDir, warnings) {
  const displays = deviceDisplays(adbExe, serial);
  const args = screencapCommand(serial, displays.ids, displays.active);
  // Three attempts across a few seconds: this host's USB link can drop the
  // device for a moment even while adb itself stays up.
  let buf = null;
  for (let attempt = 0; attempt < 3 && !isPng(buf); attempt += 1) {
    if (attempt > 0) sleep(1500);
    buf = screencapOnce(adbExe, args);
  }
  if (!isPng(buf)) {
    throw new CaptureError('tool_failed', 'adb screencap returned no readable PNG', 'android');
  }
  if (pngIsUniform(buf)) warnings.push(blankCaptureWarning());
  const rel = `${jobBaseName(job)}.png`;
  writeFileSync(path.join(outDir, rel), buf);
  return {
    rel,
    displayId: displays.ids.length > 1 ? displays.active ?? displays.ids[0] : '',
    displayCount: displays.ids.length,
  };
}

function record(adbExe, serial, job, outDir, log) {
  const seconds = Math.max(1, Math.min(SCREEN_RECORD_MAX_S, Math.ceil(job.durationMs / 1000)));
  const remote = `${REMOTE_DIR}/shotkit-${process.pid}-${Date.now()}.mp4`;
  log(`recording ${seconds}s of screen with device screenrecord`);
  const run = adb(adbExe, ['-s', serial, 'shell', 'screenrecord', '--time-limit', String(seconds), remote], {
    timeout: (seconds + 20) * 1000,
  });
  if (run.status !== 0) {
    adb(adbExe, ['-s', serial, 'shell', 'rm', remote], { timeout: 10000 });
    throw new CaptureError(
      'tool_failed',
      `adb screenrecord failed: ${(run.stderr || run.stdout || `exit ${run.status}`).toString().trim()}`,
      'android',
    );
  }
  try {
    const pull = adb(adbExe, ['-s', serial, 'pull', remote, path.join(outDir, `${jobBaseName(job)}.mp4`)], {
      timeout: 60000,
    });
    if (pull.status !== 0) {
      throw new CaptureError('tool_failed', `adb pull of the recording failed: ${pull.stderr?.toString().trim() ?? pull.status}`, 'android');
    }
  } finally {
    adb(adbExe, ['-s', serial, 'shell', 'rm', remote], { timeout: 10000 });
  }
  return `${jobBaseName(job)}.mp4`;
}

/** Why a record artifact cannot be accepted, or '' when its duration is readable. */
export function recordDurationError(artifact) {
  if (!Number.isFinite(artifact?.durationMs) || artifact.durationMs <= 0) {
    return 'device recording has no readable duration (screenrecord produced a zero-length file)';
  }
  return '';
}

/** A warning when a readable duration differs from the requested one by over 2s. */
export function recordDurationWarning(artifact, requestedMs) {
  if (!Number.isFinite(artifact?.durationMs)) return '';
  if (Math.abs(artifact.durationMs - requestedMs) > 2000) {
    return `device recorded ${artifact.durationMs}ms against a requested ${requestedMs}ms; the screen barely changed during the job`;
  }
  return '';
}

export async function captureAndroid(job, { outDir, log }) {
  const adbExe = adbExecutable();
  const versions = toolVersions();
  const toolVersion = versions.adb ?? 'unknown';

  log(`checking device ${job.device} with bundled adb ${toolVersion}`);
  ensureServer(adbExe);
  requireDevice(adbExe, job.device);
  wakeDevice(adbExe, job.device);

  let rel;
  const warnings = [];
  const screen = deviceScreenInfo(adbExe, job.device);
  let displayId = '';
  let displayCount = 0;
  if (job.mode === 'screenshot') {
    const shot = screenshot(adbExe, job.device, job, outDir, warnings);
    rel = shot.rel;
    displayId = shot.displayId;
    displayCount = shot.displayCount;
  } else {
    adb(adbExe, ['-s', job.device, 'shell', 'input', 'keyevent', 'KEYCODE_HOME'], { timeout: 10000 });
    rel = withScreenAwake(adbExe, job.device, () => record(adbExe, job.device, job, outDir, log));
  }

  const artifact = describeArtifact(outDir, rel, {
    target: 'android',
    jobId: job.id,
    tool: 'adb',
    toolVersion,
  });
  if (job.mode === 'record') {
    const durationError = recordDurationError(artifact);
    if (durationError !== '') throw new CaptureError('tool_failed', durationError, 'android');
    const warning = recordDurationWarning(artifact, job.durationMs);
    if (warning !== '') warnings.push(warning);
  }
  if (screen.density.density !== undefined) artifact.density = screen.density.density;

  const tools = {
    adb: toolVersion,
    adbBuild: versions.adbBuild ?? 'unknown',
  };
  if (screen.size.physical !== '') tools.screenSize = screen.size.physical;
  if (screen.size.override !== '') tools.screenSizeOverride = screen.size.override;
  if (screen.density.physical !== undefined) tools.screenDensity = screen.density.physical;
  if (screen.density.override !== undefined) tools.screenDensityOverride = screen.density.override;
  if (displayId !== '') tools.displayId = displayId;
  if (displayCount > 0) tools.displayCount = displayCount;
  return {
    artifacts: [artifact],
    warnings,
    tools,
  };
}
