// Linux desktop capture behind the same job contract. The session decides the
// helper: X11 drives xrandr/xdpyinfo, xdotool/xwininfo, ImageMagick import or
// scrot, and ffmpeg x11grab; Wayland drives wlr-randr/swaymsg outputs, grim,
// wf-recorder, and swaymsg/hyprctl window geometry. Tools are the session's
// own because there is no bundled Linux binary; missing tools are documented
// exit-1 failures, never downloads.
import { accessSync, constants, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { describeArtifact, jobBaseName } from '../artifact.js';
import { CaptureError } from '../errors.js';
import { captureWayland } from './linux-wayland.js';
import { captureX11 } from './linux-x11.js';

export const LINUX_RECORD_FPS = 8;

/** Which display server the environment describes, or null when neither is set. */
export function detectLinuxSession(env = process.env) {
  const wayland = String(env.WAYLAND_DISPLAY ?? '').trim();
  const xdg = String(env.XDG_SESSION_TYPE ?? '').toLowerCase();
  const display = String(env.DISPLAY ?? '').trim();
  if (wayland !== '' || xdg === 'wayland') return 'wayland';
  if (display !== '') return 'x11';
  return null;
}

function defaultRun(cmd, args, opts = {}) {
  const res = spawnSync(cmd, args, {
    encoding: opts.binary ? 'buffer' : 'utf8',
    timeout: opts.timeout ?? 15000,
    windowsHide: true,
  });
  if (res.error) {
    return { status: null, stdout: '', stderr: res.error.message, error: res.error };
  }
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

function defaultHasTool(name) {
  const dirs = String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    if (!existsSync(candidate)) continue;
    try {
      accessSync(candidate, constants.X_OK);
      return true;
    } catch {
      // not executable: keep looking along PATH
    }
  }
  return false;
}

/**
 * Capture one Linux desktop job. The options let tests run the full helper
 * flow on any host with a fake runner; production uses this process's
 * platform, environment, PATH, and spawnSync.
 */
export async function captureLinux(job, options = {}) {
  const platform = options.platform ?? process.platform;
  if (platform !== 'linux') {
    throw new CaptureError('tool_failed', 'the linux backend only runs on Linux hosts', 'linux');
  }
  const env = options.env ?? process.env;
  const session = detectLinuxSession(env);
  if (session === null) {
    throw new CaptureError(
      'target_unreachable',
      'no X11 (DISPLAY) or Wayland (WAYLAND_DISPLAY) session in the environment',
      'linux',
    );
  }
  const log = options.log ?? (() => {});
  const record = job.mode === 'record';
  const rel = `${jobBaseName(job)}.${record ? 'webm' : 'png'}`;
  const outFile = path.join(options.outDir, rel);
  rmSync(outFile, { force: true });

  const target = job.window !== undefined ? `window "${job.window}"` : `display ${job.display ?? 1}`;
  log(`capturing ${target} through ${session} helpers`);
  const ctx = {
    outDir: options.outDir,
    outFile,
    env,
    log,
    run: options.run ?? defaultRun,
    hasTool: options.hasTool ?? defaultHasTool,
    durationMs: job.durationMs ?? 0,
    fps: LINUX_RECORD_FPS,
  };

  const info = session === 'wayland' ? captureWayland(job, ctx) : captureX11(job, ctx);
  if (!existsSync(outFile)) {
    throw new CaptureError('tool_failed', `linux ${info.tool} did not write ${rel}`, 'linux');
  }
  const describe = options.describe ?? describeArtifact;
  const artifact = describe(options.outDir, rel, {
    target: 'linux',
    jobId: job.id,
    tool: info.tool,
    toolVersion: 'system',
  });
  if (info.kind === 'window') {
    artifact.window = info.title;
  } else if (info.kind === 'display') {
    artifact.display = info.display;
  }
  if (record && (typeof artifact.durationMs !== 'number' || Math.abs(artifact.durationMs - job.durationMs) > 2000)) {
    throw new CaptureError(
      'tool_failed',
      `linux recording probed ${artifact.durationMs ?? 'no duration'} against a requested ${job.durationMs}ms`,
      'linux',
    );
  }

  return {
    artifacts: [artifact],
    warnings: [],
    tools: {
      linuxSession: session,
      linuxTools: (info.tools ?? [info.tool]).join(','),
    },
  };
}
