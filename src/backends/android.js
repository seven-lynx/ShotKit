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
  const state = deviceState(adbExe, serial);
  if (state !== 'device') {
    throw new CaptureError(
      'no_device',
      state === undefined
        ? `device "${serial}" is not connected (adb devices shows no such serial)`
        : `device "${serial}" is present but "${state}", not ready for capture`,
      'android',
    );
  }
}

/**
 * A dozing or keyguard-covered phone refuses capture: the always-on display
 * and the secure lockscreen return nothing for screencap and starve
 * screenrecord of frames. Wake it and dismiss an insecure keyguard first;
 * a secure lock is left to fail honestly as no_device.
 */
function wakeDevice(adbExe, serial) {
  adb(adbExe, ['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], { timeout: 10000 });
  const dismissed = adb(adbExe, ['-s', serial, 'shell', 'wm', 'dismiss-keyguard'], { timeout: 10000 });
  if (dismissed.status !== 0) {
    throw new CaptureError('no_device', `device "${serial}" is locked behind a secure keyguard; unlock it for capture`, 'android');
  }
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

function screenshot(adbExe, serial, job, outDir) {
  let buf;
  try {
    buf = execFileSync(adbExe, ['-s', serial, 'exec-out', 'screencap', '-p'], {
      encoding: 'buffer',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 15000,
      windowsHide: true,
    });
  } catch (cause) {
    throw new CaptureError('tool_failed', `adb screencap failed: ${cause?.message ?? cause}`, 'android');
  }
  if (!buf || buf.length < 8 || buf.readUInt32BE(1) !== 0x504e470d) {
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

export async function captureAndroid(job, { outDir, log }) {
  const adbExe = adbExecutable();
  const versions = toolVersions();
  const toolVersion = versions.adb ?? 'unknown';

  log(`checking device ${job.device} with bundled adb ${toolVersion}`);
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
  if (job.mode === 'record' && Math.abs(artifact.durationMs - job.durationMs) > 2000) {
    warnings.push(
      `device recorded ${artifact.durationMs}ms against a requested ${job.durationMs}ms; the screen barely changed during the job`,
    );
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
