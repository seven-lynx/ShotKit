// Android capture on bundled adb: screencap for stills, shell screenrecord
// for short clips. No device helper daemons, no streaming - two commands and
// a pull, with every failure mapped onto the documented exit-1 codes.
import { execFileSync, spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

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

function screencapOnce(adbExe, serial) {
  try {
    return execFileSync(adbExe, ['-s', serial, 'exec-out', 'screencap', '-p'], {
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

function screenshot(adbExe, serial, job, outDir) {
  // Three attempts across a few seconds: this host's USB link can drop the
  // device for a moment even while adb itself stays up.
  let buf = null;
  for (let attempt = 0; attempt < 3 && !isPng(buf); attempt += 1) {
    if (attempt > 0) sleep(1500);
    buf = screencapOnce(adbExe, serial);
  }
  if (!isPng(buf)) {
    throw new CaptureError('tool_failed', 'adb screencap returned no readable PNG', 'android');
  }
  const rel = `${jobBaseName(job)}.png`;
  writeFileSync(path.join(outDir, rel), buf);
  return rel;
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
  if (job.mode === 'screenshot') {
    rel = screenshot(adbExe, job.device, job, outDir);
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

  return {
    artifacts: [artifact],
    warnings,
    tools: {
      adb: toolVersion,
      adbBuild: versions.adbBuild ?? 'unknown',
    },
  };
}
