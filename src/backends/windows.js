// Windows desktop capture on the real OS APIs: this module spawns PowerShell
// running src/backends/windows-capture.ps1, which calls user32/GDI directly
// (EnumWindows, EnumDisplayMonitors, PrintWindow, BitBlt). Screenshots are PNG;
// short recordings capture frames through the same Win32 calls and pipe them
// to the bundled ffmpeg (VP9 WebM). No screenshots of a browser and no
// third-party binaries beyond the pinned bundle: the machine's own desktop is
// the target. Failures map onto the documented exit-1 codes; the script's JSON
// error names decide between "the target is not there" and "the tool broke".
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeArtifact, jobBaseName } from '../artifact.js';
import { ffmpegExecutable } from '../bundle.js';
import { CaptureError } from '../errors.js';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'windows-capture.ps1');
// Below each contract budget so a hung PowerShell surfaces as a documented
// tool_failed manifest instead of a dead run.
const SCREENSHOT_TIMEOUT_MS = 25000;
const RECORD_TIMEOUT_MS = 60000;
const RECORD_FPS = 8;

// Errors that mean "what you named is not on this desktop", same family as an
// unreachable URL or a missing device. Anything else is a tool failure.
const NOT_THERE = new Set(['window_not_found', 'display_not_found']);

// The DXGI Desktop Duplication constraints from the Windows research brief:
// one duplication interface per active output, four duplicating processes per
// session by default, and rotated outputs arrive un-rotated with the image
// rotated inside the surface. GDI BitBlt under Per-Monitor V2 is the silent
// capture path that handles mixed DPI and rotation without those constraints,
// so any output that trips a constraint falls back to it. DXGI Desktop
// Duplication is not bundled; the plan reports whether the geometry would
// have been eligible.
const MAX_DXGI_PROCESSES = 4;

export function windowsCapturePath(outputs, { processes = 1 } = {}) {
  const list = Array.isArray(outputs) ? outputs : [];
  const reasons = [];
  if (list.length === 0) reasons.push('no output geometry reported');
  const dpis = new Set();
  for (let i = 0; i < list.length; i += 1) {
    const o = list[i] ?? {};
    const label = o.display !== undefined ? `display ${o.display}` : `output ${i + 1}`;
    const rotation = Number(o.rotation ?? 0);
    if (!Number.isFinite(rotation) || rotation % 360 !== 0) {
      reasons.push(`${label} is rotated ${rotation} degrees: DXGI surfaces arrive un-rotated with the image rotated inside`);
    }
    if (!(Number(o.width) > 0) || !(Number(o.height) > 0)) {
      reasons.push(`${label} has no physical-pixel rectangle`);
    }
    const dpi = Number(o.dpi);
    if (!(dpi > 0)) reasons.push(`${label} reports no readable DPI`);
    else dpis.add(dpi);
  }
  if (dpis.size > 1) {
    const sorted = [...dpis].sort((a, b) => a - b);
    reasons.push(`mixed DPI across outputs (${sorted.join('/')}): GDI BitBlt under PMv2 reads physical pixels without virtualization`);
  }
  if (processes > MAX_DXGI_PROCESSES) {
    reasons.push(`${processes} duplicating processes exceed the DXGI four-process default limit`);
  }
  const dxgiEligible = reasons.length === 0;
  if (dxgiEligible) reasons.push('DXGI Desktop Duplication is not bundled; GDI BitBlt under PMv2 is the silent capture path');
  return {
    api: 'gdi-bitblt',
    fallback: true,
    dxgiEligible,
    reasons,
  };
}

function runCapture(args, timeoutMs) {
  const res = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args],
    { encoding: 'utf8', timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
  );
  if (res.error) {
    throw new CaptureError('tool_failed', `cannot start powershell for the capture script: ${res.error.message}`, 'windows');
  }
  let info = null;
  try {
    info = JSON.parse(String(res.stdout ?? '').trim());
  } catch {
    // fall through: the script said nothing parseable
  }
  if (res.status !== 0) {
    if (info && info.error) {
      const code = NOT_THERE.has(info.error) ? 'target_unreachable' : 'tool_failed';
      throw new CaptureError(code, info.message ?? `capture script failed (${info.error})`, 'windows');
    }
    throw new CaptureError(
      'tool_failed',
      `windows capture script exited ${res.status}: ${(res.stderr ?? '').trim().slice(0, 400) || 'no stderr'}`,
      'windows',
    );
  }
  if (!info || typeof info !== 'object' || !info.kind) {
    throw new CaptureError('tool_failed', 'windows capture script returned no result object', 'windows');
  }
  return info;
}

export async function captureWindows(job, { outDir, log }) {
  if (process.platform !== 'win32') {
    throw new CaptureError('tool_failed', 'the windows backend only runs on Windows hosts', 'windows');
  }
  const record = job.mode === 'record';
  const rel = `${jobBaseName(job)}.${record ? 'webm' : 'png'}`;
  const outFile = path.join(outDir, rel);
  const args = ['-Mode', job.mode, '-OutFile', outFile];
  if (job.window !== undefined) {
    log(`capturing the topmost visible window whose title matches "${job.window}"`);
    args.push('-Window', job.window);
  } else {
    const display = job.display ?? 1;
    log(`capturing display ${display} with user32/GDI`);
    args.push('-Display', String(display));
  }
  let ffmpeg = null;
  if (record) {
    ffmpeg = ffmpegExecutable();
    log(`recording ${job.durationMs}ms at ${RECORD_FPS}fps with bundled ffmpeg`);
    args.push('-DurationMs', String(job.durationMs), '-Fps', String(RECORD_FPS), '-Ffmpeg', ffmpeg);
  }

  const info = runCapture(args, record ? RECORD_TIMEOUT_MS : SCREENSHOT_TIMEOUT_MS);
  const plan = windowsCapturePath(info.monitors, { processes: 1 });
  const toolVersion = info.osBuild ?? 'unknown';
  const artifact = describeArtifact(outDir, rel, {
    target: 'windows',
    jobId: job.id,
    tool: 'win32-gdi',
    toolVersion,
  });

  const warnings = Array.isArray(info.warnings) ? [...info.warnings] : [];
  if (artifact.width !== info.width || artifact.height !== info.height) {
    throw new CaptureError(
      'tool_failed',
      `captured ${record ? 'video' : 'PNG'} size does not match the ${info.kind} geometry`,
      'windows',
    );
  }
  if (info.kind === 'window') {
    artifact.window = info.title;
  } else if (info.kind === 'display') {
    artifact.display = info.display;
  } else {
    throw new CaptureError('tool_failed', `windows capture script returned unknown kind "${info.kind}"`, 'windows');
  }
  if (record && (typeof artifact.durationMs !== 'number' || Math.abs(artifact.durationMs - job.durationMs) > 2000)) {
    throw new CaptureError(
      'tool_failed',
      `windows recording probed ${artifact.durationMs ?? 'no duration'} against a requested ${job.durationMs}ms`,
      'windows',
    );
  }

  const tools = {
    'capture-api': 'user32/gdi32',
    'capture-path': plan.api,
    'dxgi-eligible': plan.dxgiEligible,
    dpiAwareness: info.dpiAwareness ?? 'unknown',
    windowsBuild: toolVersion,
  };
  if (ffmpeg !== null) tools.ffmpeg = path.basename(path.dirname(ffmpeg));
  return {
    artifacts: [artifact],
    warnings,
    tools,
  };
}
