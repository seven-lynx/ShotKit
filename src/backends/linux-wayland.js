// Wayland desktop capture helper. Portal-first: when gdbus can reach
// org.freedesktop.portal.ScreenCast, streams are captured through PipeWire and
// the buffer dimensions (probed from the captured frame), not the portal's
// compositor-coordinate size/position, set the output size. VIRTUAL is a new
// virtual monitor, not a workspace. wlr-screencopy (grim) is deprecated and
// ext-image-copy-capture-v1 is still testing-phase, so direct helpers stay as
// compositor-specific fallback: wlr-randr/swaymsg outputs, grim screenshots
// (gnome-screenshot for a full-screen still), swaymsg/hyprctl window geometry,
// and wf-recorder clips under coreutils timeout. A compositor with neither a
// portal nor a matching helper fails with a message naming that limit.
import { readFileSync } from 'node:fs';

import { CaptureError } from '../errors.js';
import { pngSize, webmMeta } from '../probe/media.js';

const LOOKUP_TIMEOUT_MS = 10000;
const CAPTURE_TIMEOUT_MS = 20000;
const RECORD_TIMEOUT_MS = 60000;
const PORTAL_DEST = 'org.freedesktop.portal.Desktop';
const PORTAL_PATH = '/org/freedesktop/portal/desktop';
const PORTAL_LIMIT = 'no xdg-desktop-portal ScreenCast: generic Wayland has no global window list or output geometry without the portal';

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
    throw new CaptureError('tool_failed', `${name} is required for ${why} on Wayland (Linux)`, 'linux');
  }
}

function outputs(ctx) {
  if (ctx.hasTool('wlr-randr')) {
    const json = run(ctx, 'wlr-randr', ['--json']);
    if (!json.error && json.status === 0) {
      try {
        const parsed = JSON.parse(String(json.stdout ?? ''));
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.outputs) ? parsed.outputs : null;
        if (arr) {
          const list = arr
            .filter((o) => o && typeof o.name === 'string' && o.name !== '')
            .map((o) => ({ name: o.name, x: o.x, y: o.y, width: undefined, height: undefined }));
          if (list.length > 0) return { list, source: 'wlr-randr' };
        }
      } catch {
        // older wlr-randr: fall through to the text listing
      }
    }
    const text = run(ctx, 'wlr-randr', []);
    if (!text.error && text.status === 0) {
      const names = [];
      for (const line of String(text.stdout ?? '').split(/\r?\n/)) {
        if (/^\S/.test(line)) names.push(line.trim().split(/\s+/)[0]);
      }
      if (names.length > 0) {
        return { list: names.map((name) => ({ name, width: undefined, height: undefined })), source: 'wlr-randr' };
      }
    }
  }
  if (ctx.hasTool('swaymsg')) {
    const res = run(ctx, 'swaymsg', ['-t', 'get_outputs', '-r']);
    if (!res.error && res.status === 0) {
      try {
        const parsed = JSON.parse(String(res.stdout ?? ''));
        if (Array.isArray(parsed)) {
          const list = parsed
            .filter((o) => o && typeof o.name === 'string' && o.name !== '')
            .map((o) => ({
              name: o.name,
              x: o.rect?.x,
              y: o.rect?.y,
              width: o.rect?.width,
              height: o.rect?.height,
            }));
          if (list.length > 0) return { list, source: 'swaymsg' };
        }
      } catch {
        throw new CaptureError('tool_failed', 'swaymsg returned unreadable output JSON', 'linux');
      }
    }
  }
  return null;
}

function selectDisplay(ctx, display) {
  const found = outputs(ctx);
  if (found !== null) {
    if (!Number.isInteger(display) || display < 1 || display > found.list.length) {
      throw new CaptureError(
        'target_unreachable',
        `display ${display} does not exist (${found.list.length} output(s) reported by ${found.source})`,
        'linux',
      );
    }
    return { ...found.list[display - 1], source: found.source };
  }
  if (display === 1) {
    return { name: '', width: undefined, height: undefined, source: '' };
  }
  throw new CaptureError(
    'tool_failed',
    `wlr-randr or swaymsg is required to select Wayland display ${display} (${PORTAL_LIMIT})`,
    'linux',
  );
}

function findSwayNode(node, needle, hits) {
  if (!node || typeof node !== 'object') return;
  if (
    node.type === 'con' &&
    typeof node.name === 'string' &&
    node.name.toLowerCase().includes(needle) &&
    node.visible !== false &&
    node.rect &&
    node.rect.width > 0 &&
    node.rect.height > 0
  ) {
    hits.push({
      title: node.name,
      x: node.rect.x,
      y: node.rect.y,
      width: node.rect.width,
      height: node.rect.height,
    });
  }
  for (const child of [...(node.nodes ?? []), ...(node.floating_nodes ?? [])]) {
    findSwayNode(child, needle, hits);
  }
}

function findWindow(ctx, title) {
  const needle = title.toLowerCase();
  if (ctx.hasTool('swaymsg')) {
    const res = run(ctx, 'swaymsg', ['-t', 'get_tree']);
    if (res.error || res.status !== 0) {
      throw new CaptureError('tool_failed', `swaymsg failed: ${detailOf(res)}`, 'linux');
    }
    let tree;
    try {
      tree = JSON.parse(String(res.stdout ?? ''));
    } catch {
      throw new CaptureError('tool_failed', 'swaymsg returned unreadable tree JSON', 'linux');
    }
    const hits = [];
    findSwayNode(tree, needle, hits);
    if (hits.length === 0) {
      throw new CaptureError('target_unreachable', `no visible Wayland window title contains "${title}"`, 'linux');
    }
    return { ...hits[0], tool: 'swaymsg' };
  }
  if (ctx.hasTool('hyprctl')) {
    const res = run(ctx, 'hyprctl', ['clients', '-j']);
    if (res.error || res.status !== 0) {
      throw new CaptureError('tool_failed', `hyprctl failed: ${detailOf(res)}`, 'linux');
    }
    let clients;
    try {
      clients = JSON.parse(String(res.stdout ?? ''));
    } catch {
      throw new CaptureError('tool_failed', 'hyprctl returned unreadable client JSON', 'linux');
    }
    const hit = Array.isArray(clients)
      ? clients.find(
          (c) =>
            c &&
            c.mapped !== false &&
            typeof c.title === 'string' &&
            c.title.toLowerCase().includes(needle) &&
            Array.isArray(c.at) &&
            Array.isArray(c.size) &&
            c.size[0] > 0 &&
            c.size[1] > 0,
        )
      : undefined;
    if (!hit) {
      throw new CaptureError('target_unreachable', `no visible Wayland window title contains "${title}"`, 'linux');
    }
    return {
      title: hit.title,
      x: hit.at[0],
      y: hit.at[1],
      width: hit.size[0],
      height: hit.size[1],
      tool: 'hyprctl',
    };
  }
  throw new CaptureError(
    'tool_failed',
    `Wayland window capture needs swaymsg (Sway) or hyprctl (Hyprland) to locate a window by title, and this compositor gives ${PORTAL_LIMIT}`,
    'linux',
  );
}

function wfRecorderArgs(ctx, extra) {
  const seconds = (ctx.durationMs / 1000).toFixed(3);
  return [
    '-s', 'INT', `${seconds}s`,
    'wf-recorder',
    '-f', ctx.outFile,
    '-m', 'webm',
    '-c', 'libvpx-vp9',
    '-r', String(ctx.fps),
    ...extra,
  ];
}

function acceptRecording(ctx, res) {
  const status = res.status;
  const ok = status === 0 || status === 124 || status === 130 || status === 143;
  if (res.error || !ok) {
    throw new CaptureError('tool_failed', `wf-recorder failed: ${detailOf(res) || `exit ${status}`}`, 'linux');
  }
}

/**
 * The output geometry of one portal stream: the PipeWire buffer is the truth.
 * The portal reports `size` and `position` in compositor coordinates that may
 * differ from buffer pixels, so the output width/height come from the measured
 * buffer and the portal size is kept only for reference. VIRTUAL (4) adds a
 * virtual monitor, not a workspace.
 */
export function portalOutputGeometry(stream, buffer) {
  const size = stream?.size ?? {};
  const pos = stream?.position ?? {};
  const measured = buffer ?? stream?.buffer ?? {};
  const width = Number(measured.width);
  const height = Number(measured.height);
  const node = stream?.node ?? stream?.id;
  if (!(width > 0) || !(height > 0)) {
    throw new CaptureError(
      'tool_failed',
      `portal stream ${node ?? '?'} has no PipeWire buffer size (portal reported ${size.width ?? '?'}x${size.height ?? '?'}, which is compositor coordinates, not pixels)`,
      'linux',
    );
  }
  const sourceType = Number(stream?.type ?? stream?.sourceType ?? 0);
  return {
    node,
    x: Number.isFinite(Number(pos.x)) ? Number(pos.x) : 0,
    y: Number.isFinite(Number(pos.y)) ? Number(pos.y) : 0,
    width,
    height,
    portalWidth: Number.isFinite(Number(size.width)) ? Number(size.width) : undefined,
    portalHeight: Number.isFinite(Number(size.height)) ? Number(size.height) : undefined,
    virtual: stream?.virtual === true || sourceType === 4,
  };
}

/** Resolve every portal stream against its measured PipeWire buffer geometry. */
export function resolvePortalStreams(streams, buffers = []) {
  const list = Array.isArray(streams) ? streams : [];
  const byNode = new Map();
  for (const b of buffers) {
    if (b && b.node !== undefined && b.node !== null) byNode.set(String(b.node), b);
  }
  return list.map((stream, index) => {
    const node = stream?.node ?? stream?.id;
    const measured = (node !== undefined && byNode.get(String(node))) || buffers[index] || null;
    return portalOutputGeometry(stream, measured);
  });
}

/** Parse the ScreenCast Start reply into its stream list. */
export function parsePortalStreams(text) {
  const raw = String(text ?? '').trim();
  if (raw === '') {
    throw new CaptureError('tool_failed', 'xdg-desktop-portal ScreenCast returned no streams', 'linux');
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CaptureError('tool_failed', 'xdg-desktop-portal ScreenCast returned unreadable stream JSON', 'linux');
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.streams) ? parsed.streams : null;
  if (list === null || list.length === 0) {
    throw new CaptureError('tool_failed', 'xdg-desktop-portal ScreenCast returned no streams', 'linux');
  }
  return list;
}

function portalProbe(ctx) {
  if (!ctx.hasTool('gdbus')) return null;
  const res = run(ctx, 'gdbus', [
    'call', '--session', '--dest', PORTAL_DEST, '--object-path', PORTAL_PATH,
    '--method', 'org.freedesktop.DBus.Properties.Get',
    'org.freedesktop.portal.ScreenCast', 'version',
  ]);
  if (res.error || res.status !== 0) return null;
  return String(res.stdout ?? '').trim();
}

function portalCall(ctx, method, args) {
  const res = run(ctx, 'gdbus', [
    'call', '--session', '--dest', PORTAL_DEST, '--object-path', PORTAL_PATH,
    '--method', method, ...args,
  ]);
  if (res.error || res.status !== 0) {
    throw new CaptureError('tool_failed', `xdg-desktop-portal ${method.split('.').pop()} failed: ${detailOf(res)}`, 'linux');
  }
  return String(res.stdout ?? '').trim();
}

function probeBuffer(file, record) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    return null;
  }
  if (record) {
    const meta = webmMeta(buf);
    return meta.playable && meta.width > 0 && meta.height > 0
      ? { width: meta.width, height: meta.height }
      : null;
  }
  return pngSize(buf) ?? null;
}

function portalStreamFor(ctx, job) {
  portalCall(ctx, 'org.freedesktop.portal.ScreenCast.CreateSession', [
    "{'handle_token': <'shotkit'>, 'session_handle_token': <'shotkit'>}",
  ]);
  const session = `${PORTAL_PATH}/session/shotkit`;
  // 1 MONITOR, 2 WINDOW; 4 VIRTUAL would be a new virtual monitor, not a workspace.
  const sourceType = job.window !== undefined ? 2 : 1;
  portalCall(ctx, 'org.freedesktop.portal.ScreenCast.SelectSources', [
    session,
    `{'types': <uint32 ${sourceType}>, 'multiple': <false>}`,
  ]);
  const streams = parsePortalStreams(
    portalCall(ctx, 'org.freedesktop.portal.ScreenCast.Start', [session, '']),
  );
  const display = job.display ?? 1;
  const index = job.window !== undefined ? 0 : display - 1;
  if (!Number.isInteger(index) || index < 0 || index >= streams.length) {
    throw new CaptureError(
      'target_unreachable',
      `display ${display} does not exist (${streams.length} portal stream(s) reported)`,
      'linux',
    );
  }
  return streams[index];
}

function gstPortalArgs(node, ctx, record) {
  const source = ['pipewiresrc', `path=${node}`];
  if (record) {
    return [
      '-q', '-e', ...source,
      '!', 'videoconvert',
      '!', 'videorate', '!', 'video/x-raw,framerate=8/1',
      '!', 'vp9enc', '!', 'webmmux',
      '!', 'filesink', `location=${ctx.outFile}`,
    ];
  }
  return [
    '-q', ...source, 'num-buffers=1',
    '!', 'videoconvert',
    '!', 'pngenc',
    '!', 'filesink', `location=${ctx.outFile}`,
  ];
}

function capturePortal(job, ctx) {
  const record = job.mode === 'record';
  requireTool(ctx, 'gst-launch-1.0', 'consuming an xdg-desktop-portal ScreenCast PipeWire stream');
  const stream = portalStreamFor(ctx, job);
  const node = stream.node ?? stream.id;
  if (node === undefined || node === null) {
    throw new CaptureError('tool_failed', 'portal stream reported no PipeWire node id', 'linux');
  }
  const args = gstPortalArgs(String(node), ctx, record);
  if (record) {
    requireTool(ctx, 'timeout', 'stopping a Wayland recording after durationMs');
    const seconds = (ctx.durationMs / 1000).toFixed(3);
    const res = run(ctx, 'timeout', ['-s', 'INT', `${seconds}s`, 'gst-launch-1.0', ...args], {
      timeout: RECORD_TIMEOUT_MS,
    });
    acceptRecording(ctx, res);
  } else {
    mustRun(ctx, 'gst-launch-1.0', args, { timeout: CAPTURE_TIMEOUT_MS });
  }
  const buffer = probeBuffer(ctx.outFile, record) ?? stream.buffer ?? null;
  const geom = buffer ? portalOutputGeometry(stream, buffer) : null;
  const display = job.display ?? 1;
  const base = {
    x: geom?.x,
    y: geom?.y,
    width: geom?.width,
    height: geom?.height,
    display: job.window !== undefined ? null : display,
    tool: 'xdg-desktop-portal',
    tools: ['gdbus', 'gst-launch-1.0', ...(record ? ['timeout'] : [])],
  };
  if (job.window !== undefined) return { kind: 'window', title: job.window, ...base };
  return { kind: 'display', title: `portal:${node}`, ...base };
}

export function captureWayland(job, ctx) {
  if (portalProbe(ctx) !== null) return capturePortal(job, ctx);
  const record = job.mode === 'record';
  if (job.window !== undefined) {
    const win = findWindow(ctx, job.window);
    const geometry = `${win.x},${win.y} ${win.width}x${win.height}`;
    if (record) {
      requireTool(ctx, 'wf-recorder', 'recording');
      requireTool(ctx, 'timeout', 'stopping a Wayland recording after durationMs');
      const res = run(ctx, 'timeout', wfRecorderArgs(ctx, ['-g', geometry]), { timeout: RECORD_TIMEOUT_MS });
      acceptRecording(ctx, res);
      return {
        kind: 'window', title: win.title, x: win.x, y: win.y, width: win.width, height: win.height,
        display: null, tool: 'wf-recorder', tools: [win.tool, 'wf-recorder', 'timeout'],
      };
    }
    requireTool(ctx, 'grim', `screenshots (${PORTAL_LIMIT})`);
    mustRun(ctx, 'grim', ['-g', geometry, ctx.outFile], { timeout: CAPTURE_TIMEOUT_MS });
    return {
      kind: 'window', title: win.title, x: win.x, y: win.y, width: win.width, height: win.height,
      display: null, tool: 'grim', tools: [win.tool, 'grim'],
    };
  }

  const display = job.display ?? 1;
  const mon = selectDisplay(ctx, display);
  const selectArgs = mon.name ? ['-o', mon.name] : [];
  if (record) {
    requireTool(ctx, 'wf-recorder', 'recording');
    requireTool(ctx, 'timeout', 'stopping a Wayland recording after durationMs');
    const res = run(ctx, 'timeout', wfRecorderArgs(ctx, selectArgs), { timeout: RECORD_TIMEOUT_MS });
    acceptRecording(ctx, res);
    return {
      kind: 'display', title: mon.name, x: mon.x, y: mon.y, width: mon.width, height: mon.height,
      display, tool: 'wf-recorder',
      tools: [...(mon.source ? [mon.source] : []), 'wf-recorder', 'timeout'],
    };
  }

  if (ctx.hasTool('grim')) {
    mustRun(ctx, 'grim', [...selectArgs, ctx.outFile], { timeout: CAPTURE_TIMEOUT_MS });
    return {
      kind: 'display', title: mon.name, x: mon.x, y: mon.y, width: mon.width, height: mon.height,
      display, tool: 'grim', tools: [...(mon.source ? [mon.source] : []), 'grim'],
    };
  }
  if (display === 1 && ctx.hasTool('gnome-screenshot')) {
    mustRun(ctx, 'gnome-screenshot', ['-f', ctx.outFile], { timeout: 30000 });
    return {
      kind: 'display', title: '', width: undefined, height: undefined,
      display, tool: 'gnome-screenshot', tools: ['gnome-screenshot'],
    };
  }
  requireTool(ctx, 'grim', `screenshots (${PORTAL_LIMIT})`);
  return null;
}
