// X11 desktop capture helper. Geometry comes from xrandr --listmonitors (or
// xdpyinfo for a single screen), windows from xdotool search + xwininfo,
// stills from ImageMagick import (or scrot), and clips from ffmpeg x11grab.
// Every failure is a CaptureError with the documented exit-1 code and target.
import { CaptureError } from '../errors.js';

const LOOKUP_TIMEOUT_MS = 10000;
const CAPTURE_TIMEOUT_MS = 20000;
const RECORD_TIMEOUT_MS = 60000;

function run(ctx, cmd, args, opts = {}) {
  return ctx.run(cmd, args, { timeout: opts.timeout ?? LOOKUP_TIMEOUT_MS });
}

function detailOf(res) {
  return String(res.stderr || res.error?.message || `exit ${res.status}`).trim().split(/\r?\n/)[0];
}

function mustRun(ctx, cmd, args, opts = {}) {
  const res = run(ctx, cmd, args, opts);
  if (res.error || res.status !== 0) {
    throw new CaptureError('tool_failed', `${cmd} failed: ${detailOf(res) || `exit ${res.status}`}`, 'linux');
  }
  return String(res.stdout ?? '');
}

function requireTool(ctx, name, why) {
  if (!ctx.hasTool(name)) {
    throw new CaptureError('tool_failed', `${name} is required for ${why} on X11 (Linux)`, 'linux');
  }
}

function monitors(ctx) {
  if (ctx.hasTool('xrandr')) {
    const out = mustRun(ctx, 'xrandr', ['--listmonitors']);
    const list = [];
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!/^\d+:/.test(trimmed)) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length < 4) continue;
      // Geometry is WIDTH/MMxHEIGHT/MM+X+Y; normalize "+-" to "-" when a
      // monitor sits left of or above the origin.
      const geometry = parts[2].replace(/\+-/g, '-');
      const m = /^(\d+)\/\d+x(\d+)\/\d+([+-]\d+)([+-]\d+)$/.exec(geometry);
      if (!m) continue;
      list.push({
        width: Number(m[1]),
        height: Number(m[2]),
        x: Number(m[3]),
        y: Number(m[4]),
        name: parts[parts.length - 1],
      });
    }
    if (list.length === 0) {
      throw new CaptureError('tool_failed', 'xrandr --listmonitors reported no monitors', 'linux');
    }
    return { list, tool: 'xrandr' };
  }
  if (ctx.hasTool('xdpyinfo')) {
    const out = mustRun(ctx, 'xdpyinfo', []);
    const m = /dimensions:\s+(\d+)x(\d+) pixels/.exec(out);
    if (!m) {
      throw new CaptureError('tool_failed', 'xdpyinfo reported no screen dimensions', 'linux');
    }
    return {
      list: [{ width: Number(m[1]), height: Number(m[2]), x: 0, y: 0, name: '' }],
      tool: 'xdpyinfo',
    };
  }
  throw new CaptureError('tool_failed', 'xrandr or xdpyinfo is required for X11 display geometry', 'linux');
}

function findWindow(ctx, title) {
  requireTool(ctx, 'xdotool', 'window lookup');
  requireTool(ctx, 'xwininfo', 'window geometry');
  const search = run(ctx, 'xdotool', ['search', '--onlyvisible', '--name', title]);
  if (search.error || search.status !== 0 || String(search.stdout ?? '').trim() === '') {
    throw new CaptureError('target_unreachable', `no visible X11 window title contains "${title}"`, 'linux');
  }
  const id = String(search.stdout).trim().split(/\s+/)[0];
  const geom = mustRun(ctx, 'xwininfo', ['-id', id]);
  const num = (pattern) => {
    const m = pattern.exec(geom);
    return m ? Number(m[1]) : NaN;
  };
  const x = num(/Absolute upper-left X:\s*(-?\d+)/);
  const y = num(/Absolute upper-left Y:\s*(-?\d+)/);
  const width = num(/Width:\s*(-?\d+)/);
  const height = num(/Height:\s*(-?\d+)/);
  if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) {
    throw new CaptureError('tool_failed', `xwininfo did not report geometry for window ${id}`, 'linux');
  }
  const named = run(ctx, 'xdotool', ['getwindowname', id]);
  const matched = !named.error && named.status === 0 ? String(named.stdout ?? '').trim() : '';
  return { id, title: matched || title, x, y, width, height };
}

function x11grabArgs(rect, ctx) {
  const display = String(ctx.env.DISPLAY ?? ':0');
  const seconds = (ctx.durationMs / 1000).toFixed(3);
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'x11grab', '-video_size', `${rect.width}x${rect.height}`,
    '-framerate', String(ctx.fps),
    '-i', `${display}+${rect.x},${rect.y}`,
    '-t', seconds,
    '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '0', '-crf', '38', '-f', 'webm', ctx.outFile,
  ];
}

export function captureX11(job, ctx) {
  const record = job.mode === 'record';
  if (job.window !== undefined) {
    requireTool(ctx, 'xdotool', 'window lookup');
    const win = findWindow(ctx, job.window);
    if (record) {
      requireTool(ctx, 'ffmpeg', 'recording');
      mustRun(ctx, 'ffmpeg', x11grabArgs(win, ctx), { timeout: RECORD_TIMEOUT_MS });
      return {
        kind: 'window', title: win.title, x: win.x, y: win.y, width: win.width, height: win.height,
        display: null, tool: 'ffmpeg', tools: ['xdotool', 'xwininfo', 'ffmpeg'],
      };
    }
    requireTool(ctx, 'import', 'window screenshots');
    mustRun(ctx, 'import', ['-window', win.id, ctx.outFile], { timeout: CAPTURE_TIMEOUT_MS });
    return {
      kind: 'window', title: win.title, x: win.x, y: win.y, width: win.width, height: win.height,
      display: null, tool: 'import', tools: ['xdotool', 'xwininfo', 'import'],
    };
  }

  const display = job.display ?? 1;
  const { list, tool: geomTool } = monitors(ctx);
  if (!Number.isInteger(display) || display < 1 || display > list.length) {
    throw new CaptureError(
      'target_unreachable',
      `display ${display} does not exist (${list.length} monitor(s) reported by ${geomTool})`,
      'linux',
    );
  }
  const mon = list[display - 1];

  if (record) {
    requireTool(ctx, 'ffmpeg', 'recording');
    mustRun(ctx, 'ffmpeg', x11grabArgs(mon, ctx), { timeout: RECORD_TIMEOUT_MS });
    return {
      kind: 'display', title: mon.name, x: mon.x, y: mon.y, width: mon.width, height: mon.height,
      display, tool: 'ffmpeg', tools: [geomTool, 'ffmpeg'],
    };
  }

  if (ctx.hasTool('import')) {
    mustRun(
      ctx,
      'import',
      ['-window', 'root', '-crop', `${mon.width}x${mon.height}+${mon.x}+${mon.y}`, '+repage', ctx.outFile],
      { timeout: CAPTURE_TIMEOUT_MS },
    );
    return {
      kind: 'display', title: mon.name, x: mon.x, y: mon.y, width: mon.width, height: mon.height,
      display, tool: 'import', tools: [geomTool, 'import'],
    };
  }
  requireTool(ctx, 'scrot', 'display screenshots');
  mustRun(
    ctx,
    'scrot',
    ['-a', `${mon.x},${mon.y},${mon.width},${mon.height}`, '-o', ctx.outFile],
    { timeout: CAPTURE_TIMEOUT_MS },
  );
  return {
    kind: 'display', title: mon.name, x: mon.x, y: mon.y, width: mon.width, height: mon.height,
    display, tool: 'scrot', tools: [geomTool, 'scrot'],
  };
}
