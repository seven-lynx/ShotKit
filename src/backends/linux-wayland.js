// Wayland desktop capture helper. Outputs come from wlr-randr or swaymsg,
// screenshots from grim (with a gnome-screenshot fallback for a full-screen
// still), windows from the compositor tree (swaymsg or hyprctl), and clips
// from wf-recorder stopped by coreutils timeout so durationMs is honoured.
// Generic Wayland exposes no global window list: a window job without a
// supporting compositor query is a documented tool_failed error.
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
    `wlr-randr or swaymsg is required to select Wayland display ${display}`,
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
    'Wayland window capture needs swaymsg (Sway) or hyprctl (Hyprland) to locate a window by title',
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

export function captureWayland(job, ctx) {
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
    requireTool(ctx, 'grim', 'screenshots');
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
  requireTool(ctx, 'grim', 'screenshots');
  return null;
}
