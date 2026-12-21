// Desktop capture step 03: Linux X11 and Wayland helpers behind the same job
// contract. No Linux host is needed: each test injects a fake command runner
// and tool set, so helper selection, argument construction, parsing, error
// mapping, and manifest fields are exercised deterministically. The CLI case
// proves a linux job on a non-Linux host fails with the documented shape.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { captureLinux, detectLinuxSession } from '../src/backends/linux.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');

function writesOut(args, status = 0, stdout = '') {
  const out = args.find((a) => /\.(png|webm)$/i.test(String(a)));
  if (out) writeFileSync(out, 'stub');
  return { status, stdout, stderr: '' };
}

function makeDescribe(calls) {
  return (outDir, rel, meta) => {
    calls.push({ outDir, rel, meta });
    const video = rel.endsWith('.webm');
    const artifact = {
      path: rel,
      kind: video ? 'video' : 'image',
      mime: video ? 'video/webm' : 'image/png',
      bytes: 4,
      sha256: '0'.repeat(64),
      target: meta.target,
      createdAt: '2026-12-21T00:00:00.000Z',
      tool: meta.tool,
      toolVersion: meta.toolVersion,
      width: 640,
      height: 480,
    };
    if (meta.jobId !== undefined) artifact.jobId = meta.jobId;
    if (video) artifact.durationMs = 1000;
    return artifact;
  };
}

function setup(t, { env, tools, routes }) {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'shotkit-linux-'));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));
  const runCalls = [];
  const describeCalls = [];
  const toolSet = new Set(tools);
  const run = (cmd, args) => {
    runCalls.push({ cmd, args: [...args] });
    const route = routes[cmd];
    if (typeof route === 'function') return route(args);
    if (route !== undefined) return route;
    return { status: 127, stdout: '', stderr: `${cmd}: not found` };
  };
  return {
    outDir,
    runCalls,
    describeCalls,
    opts: {
      platform: 'linux',
      env,
      outDir,
      run,
      hasTool: (name) => toolSet.has(name),
      describe: makeDescribe(describeCalls),
      log: () => {},
    },
  };
}

function rejectsWith(promise, code, pattern) {
  return assert.rejects(promise, (error) => {
    assert.equal(error.code, code);
    assert.equal(error.target, 'linux');
    if (pattern !== undefined) assert.match(error.message, pattern);
    return true;
  });
}

const XRANDR_TWO = [
  'Monitors: 2',
  ' 0: +*eDP-1 1920/344x1080/193+0+0  eDP-1',
  ' 1: +HDMI-1 2560/600x1440/340+1920+0  HDMI-1',
  '',
].join('\n');

const SWAY_TREE = {
  type: 'root',
  nodes: [
    {
      type: 'output',
      nodes: [
        {
          type: 'workspace',
          nodes: [
            { type: 'con', name: 'Home', rect: { x: 0, y: 0, width: 100, height: 100 }, visible: true, nodes: [] },
            {
              type: 'con',
              name: 'Term - build',
              rect: { x: 100, y: 200, width: 800, height: 600 },
              visible: true,
              nodes: [],
            },
          ],
        },
      ],
    },
  ],
};

test('detectLinuxSession prefers Wayland when present, then X11, else null', () => {
  assert.equal(detectLinuxSession({}), null);
  assert.equal(detectLinuxSession({ WAYLAND_DISPLAY: 'wayland-0' }), 'wayland');
  assert.equal(detectLinuxSession({ XDG_SESSION_TYPE: 'wayland' }), 'wayland');
  assert.equal(detectLinuxSession({ WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' }), 'wayland');
  assert.equal(detectLinuxSession({ DISPLAY: ':0' }), 'x11');
  assert.equal(detectLinuxSession({ DISPLAY: ':1', XDG_SESSION_TYPE: 'x11' }), 'x11');
});

test('linux x11 display screenshot crops the selected xrandr monitor with import', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xrandr', 'import'],
    routes: {
      xrandr: { status: 0, stdout: XRANDR_TWO, stderr: '' },
      import: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'desk', target: 'linux', mode: 'screenshot', display: 2 }, opts);
  const art = result.artifacts[0];
  assert.equal(art.path, 'desk.png');
  assert.equal(art.target, 'linux');
  assert.equal(art.display, 2);
  assert.equal(art.tool, 'import');
  assert.deepEqual(result.tools, { linuxSession: 'x11', linuxTools: 'xrandr,import' });
  const imp = runCalls.find((c) => c.cmd === 'import');
  const out = path.join(outDir, 'desk.png');
  assert.deepEqual(imp.args, ['-window', 'root', '-crop', '2560x1440+1920+0', '+repage', out]);
});

test('linux x11 window screenshot resolves the title through xdotool and xwininfo', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xdotool', 'xwininfo', 'import'],
    routes: {
      xdotool: (args) => {
        if (args[0] === 'search') return { status: 0, stdout: '0x400001\n', stderr: '' };
        if (args[0] === 'getwindowname') return { status: 0, stdout: 'Notes - ShotKit\n', stderr: '' };
        return { status: 1, stdout: '', stderr: 'unexpected' };
      },
      xwininfo: {
        status: 0,
        stdout: [
          'xwininfo: Window id: 0x400001 "Notes"',
          '  Absolute upper-left X:  120',
          '  Absolute upper-left Y:  80',
          '  Width: 800',
          '  Height: 600',
          '',
        ].join('\n'),
        stderr: '',
      },
      import: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'win', target: 'linux', mode: 'screenshot', window: 'Notes' }, opts);
  const art = result.artifacts[0];
  assert.equal(art.window, 'Notes - ShotKit');
  assert.equal(art.tool, 'import');
  assert.deepEqual(result.tools, { linuxSession: 'x11', linuxTools: 'xdotool,xwininfo,import' });
  const search = runCalls.find((c) => c.cmd === 'xdotool' && c.args[0] === 'search');
  assert.deepEqual(search.args, ['search', '--onlyvisible', '--name', 'Notes']);
  const imp = runCalls.find((c) => c.cmd === 'import');
  assert.deepEqual(imp.args, ['-window', '0x400001', path.join(outDir, 'win.png')]);
});

test('linux x11 display record uses ffmpeg x11grab with monitor geometry and duration', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xrandr', 'ffmpeg'],
    routes: {
      xrandr: { status: 0, stdout: XRANDR_TWO, stderr: '' },
      ffmpeg: (args) => writesOut(args),
    },
  });
  const result = await captureLinux(
    { id: 'clip', target: 'linux', mode: 'record', display: 1, durationMs: 1000 },
    opts,
  );
  const art = result.artifacts[0];
  assert.equal(art.path, 'clip.webm');
  assert.equal(art.kind, 'video');
  assert.equal(art.tool, 'ffmpeg');
  assert.deepEqual(result.tools, { linuxSession: 'x11', linuxTools: 'xrandr,ffmpeg' });
  const ff = runCalls.find((c) => c.cmd === 'ffmpeg');
  const out = path.join(outDir, 'clip.webm');
  assert.ok(ff.args.includes('x11grab'));
  assert.equal(ff.args[ff.args.indexOf('-video_size') + 1], '1920x1080');
  assert.equal(ff.args[ff.args.indexOf('-framerate') + 1], '8');
  assert.equal(ff.args[ff.args.indexOf('-i') + 1], ':0+0,0');
  assert.equal(ff.args[ff.args.indexOf('-t') + 1], '1.000');
  assert.equal(ff.args[ff.args.length - 1], out);
  assert.ok(ff.args.includes('libvpx-vp9'));
});

test('linux x11 display screenshot falls back to xdpyinfo geometry and scrot', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xdpyinfo', 'scrot'],
    routes: {
      xdpyinfo: {
        status: 0,
        stdout: 'screen #0:\n  dimensions:    1366x768 pixels (361x203 millimeters)\n',
        stderr: '',
      },
      scrot: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'small', target: 'linux', mode: 'screenshot' }, opts);
  const art = result.artifacts[0];
  assert.equal(art.display, 1);
  assert.equal(art.tool, 'scrot');
  assert.deepEqual(result.tools, { linuxSession: 'x11', linuxTools: 'xdpyinfo,scrot' });
  const scrot = runCalls.find((c) => c.cmd === 'scrot');
  assert.deepEqual(scrot.args, ['-a', '0,0,1366,768', '-o', path.join(outDir, 'small.png')]);
});

test('linux x11 failure shapes: no session, missing tool, missing window, bad display, tool error', async (t) => {
  const noSession = setup(t, { env: {}, tools: [], routes: {} });
  await rejectsWith(
    captureLinux({ id: 'a', target: 'linux', mode: 'screenshot' }, noSession.opts),
    'target_unreachable',
    /session/,
  );

  const noXd = setup(t, { env: { DISPLAY: ':0' }, tools: ['xwininfo', 'import'], routes: {} });
  await rejectsWith(
    captureLinux({ id: 'b', target: 'linux', mode: 'screenshot', window: 'Notes' }, noXd.opts),
    'tool_failed',
    /xdotool/,
  );

  const noWin = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xdotool', 'xwininfo', 'import'],
    routes: {
      xdotool: { status: 1, stdout: '', stderr: 'no match' },
    },
  });
  await rejectsWith(
    captureLinux({ id: 'c', target: 'linux', mode: 'screenshot', window: 'Ghost' }, noWin.opts),
    'target_unreachable',
    /Ghost/,
  );

  const badDisplay = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xrandr', 'import'],
    routes: { xrandr: { status: 0, stdout: XRANDR_TWO, stderr: '' } },
  });
  await rejectsWith(
    captureLinux({ id: 'd', target: 'linux', mode: 'screenshot', display: 9 }, badDisplay.opts),
    'target_unreachable',
    /display 9/,
  );

  const ffFails = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xrandr', 'ffmpeg'],
    routes: {
      xrandr: { status: 0, stdout: XRANDR_TWO, stderr: '' },
      ffmpeg: { status: 1, stdout: '', stderr: 'x11grab: cannot open display' },
    },
  });
  await rejectsWith(
    captureLinux({ id: 'e', target: 'linux', mode: 'record', durationMs: 1000 }, ffFails.opts),
    'tool_failed',
    /ffmpeg/,
  );
});

test('linux wayland display screenshot selects an output with wlr-randr and grim', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['wlr-randr', 'grim'],
    routes: {
      'wlr-randr': (args) => {
        if (args[0] === '--json') return { status: 1, stdout: '', stderr: 'unknown option' };
        return {
          status: 0,
          stdout: 'eDP-1 "BOE 0x095F"\n  Modes:\n    1920x1080\nHDMI-A-1 "Dell"\n  Modes:\n    2560x1440\n',
          stderr: '',
        };
      },
      grim: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'wdesk', target: 'linux', mode: 'screenshot', display: 2 }, opts);
  const art = result.artifacts[0];
  assert.equal(art.display, 2);
  assert.equal(art.tool, 'grim');
  assert.deepEqual(result.tools, { linuxSession: 'wayland', linuxTools: 'wlr-randr,grim' });
  const grim = runCalls.find((c) => c.cmd === 'grim');
  assert.deepEqual(grim.args, ['-o', 'HDMI-A-1', path.join(outDir, 'wdesk.png')]);
});

test('linux wayland window screenshot finds the sway tree geometry and crops with grim', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['swaymsg', 'grim'],
    routes: {
      swaymsg: { status: 0, stdout: JSON.stringify(SWAY_TREE), stderr: '' },
      grim: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'wsway', target: 'linux', mode: 'screenshot', window: 'Term' }, opts);
  const art = result.artifacts[0];
  assert.equal(art.window, 'Term - build');
  assert.equal(art.tool, 'grim');
  assert.deepEqual(result.tools, { linuxSession: 'wayland', linuxTools: 'swaymsg,grim' });
  const grim = runCalls.find((c) => c.cmd === 'grim');
  assert.deepEqual(grim.args, ['-g', '100,200 800x600', path.join(outDir, 'wsway.png')]);
});

test('linux wayland window screenshot finds hyprland clients geometry', async (t) => {
  const { runCalls, opts } = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['hyprctl', 'grim'],
    routes: {
      hyprctl: {
        status: 0,
        stdout: JSON.stringify([
          { mapped: false, title: 'Editor - hidden', at: [0, 0], size: [10, 10] },
          { mapped: true, title: 'Editor - notes', at: [40, 50], size: [1024, 768] },
        ]),
        stderr: '',
      },
      grim: (args) => writesOut(args),
    },
  });
  const result = await captureLinux({ id: 'whypr', target: 'linux', mode: 'screenshot', window: 'notes' }, opts);
  assert.equal(result.artifacts[0].window, 'Editor - notes');
  assert.deepEqual(result.tools, { linuxSession: 'wayland', linuxTools: 'hyprctl,grim' });
  const grim = runCalls.find((c) => c.cmd === 'grim');
  assert.deepEqual(grim.args[0], '-g');
  assert.equal(grim.args[1], '40,50 1024x768');
});

test('linux wayland display record runs wf-recorder under timeout for the requested duration', async (t) => {
  const { outDir, runCalls, opts } = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['swaymsg', 'wf-recorder', 'timeout'],
    routes: {
      swaymsg: {
        status: 0,
        stdout: JSON.stringify([{ name: 'DP-1', rect: { x: 0, y: 0, width: 1920, height: 1080 } }]),
        stderr: '',
      },
      timeout: (args) => writesOut(args, 124),
    },
  });
  const result = await captureLinux(
    { id: 'wclip', target: 'linux', mode: 'record', display: 1, durationMs: 1000 },
    opts,
  );
  const art = result.artifacts[0];
  assert.equal(art.path, 'wclip.webm');
  assert.equal(art.kind, 'video');
  assert.equal(art.display, 1);
  assert.equal(art.tool, 'wf-recorder');
  assert.deepEqual(result.tools, { linuxSession: 'wayland', linuxTools: 'swaymsg,wf-recorder,timeout' });
  const timeout = runCalls.find((c) => c.cmd === 'timeout');
  assert.deepEqual(timeout.args, [
    '-s', 'INT', '1.000s',
    'wf-recorder',
    '-f', path.join(outDir, 'wclip.webm'),
    '-m', 'webm',
    '-c', 'libvpx-vp9',
    '-r', '8',
    '-o', 'DP-1',
  ]);
});

test('linux wayland window record passes the sway geometry region to wf-recorder', async (t) => {
  const { runCalls, opts } = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['swaymsg', 'wf-recorder', 'timeout'],
    routes: {
      swaymsg: { status: 0, stdout: JSON.stringify(SWAY_TREE), stderr: '' },
      timeout: (args) => writesOut(args, 124),
    },
  });
  const result = await captureLinux(
    { id: 'wwinclip', target: 'linux', mode: 'record', window: 'Term', durationMs: 1000 },
    opts,
  );
  assert.equal(result.artifacts[0].window, 'Term - build');
  assert.deepEqual(result.tools, { linuxSession: 'wayland', linuxTools: 'swaymsg,wf-recorder,timeout' });
  const timeout = runCalls.find((c) => c.cmd === 'timeout');
  assert.ok(timeout.args.includes('-g'));
  assert.equal(timeout.args[timeout.args.indexOf('-g') + 1], '100,200 800x600');
});

test('linux wayland failure shapes: missing helpers, missing window, unsupported display', async (t) => {
  const noGrim = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['wlr-randr'],
    routes: { 'wlr-randr': { status: 1, stdout: '', stderr: '' } },
  });
  await rejectsWith(
    captureLinux({ id: 'a', target: 'linux', mode: 'screenshot' }, noGrim.opts),
    'tool_failed',
    /grim/,
  );

  const noWindow = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['swaymsg', 'grim'],
    routes: { swaymsg: { status: 0, stdout: JSON.stringify(SWAY_TREE), stderr: '' } },
  });
  await rejectsWith(
    captureLinux({ id: 'b', target: 'linux', mode: 'screenshot', window: 'Ghost' }, noWindow.opts),
    'target_unreachable',
    /Ghost/,
  );

  const noQuery = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['grim'],
    routes: {},
  });
  await rejectsWith(
    captureLinux({ id: 'c', target: 'linux', mode: 'screenshot', window: 'Term' }, noQuery.opts),
    'tool_failed',
    /swaymsg|hyprctl/,
  );

  const noOutputSelect = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['grim'],
    routes: {},
  });
  await rejectsWith(
    captureLinux({ id: 'd', target: 'linux', mode: 'screenshot', display: 2 }, noOutputSelect.opts),
    'tool_failed',
    /wlr-randr or swaymsg/,
  );

  const noRecorder = setup(t, {
    env: { WAYLAND_DISPLAY: 'wayland-0' },
    tools: ['swaymsg'],
    routes: {
      swaymsg: {
        status: 0,
        stdout: JSON.stringify([{ name: 'DP-1', rect: { x: 0, y: 0, width: 1920, height: 1080 } }]),
        stderr: '',
      },
    },
  });
  await rejectsWith(
    captureLinux({ id: 'e', target: 'linux', mode: 'record', durationMs: 1000 }, noRecorder.opts),
    'tool_failed',
    /wf-recorder/,
  );
});

test('linux record duration outside the 2s tolerance fails instead of claiming the clip', async (t) => {
  const { opts } = setup(t, {
    env: { DISPLAY: ':0' },
    tools: ['xrandr', 'ffmpeg'],
    routes: {
      xrandr: { status: 0, stdout: XRANDR_TWO, stderr: '' },
      ffmpeg: (args) => writesOut(args),
    },
  });
  await rejectsWith(
    captureLinux({ id: 'short', target: 'linux', mode: 'record', durationMs: 4000 }, opts),
    'tool_failed',
    /probed 1000 against a requested 4000ms/,
  );
});

test('linux backend refuses non-Linux hosts with tool_failed', async (t) => {
  const { opts } = setup(t, { env: { DISPLAY: ':0' }, tools: ['xrandr', 'import'], routes: {} });
  await rejectsWith(
    captureLinux({ id: 'x', target: 'linux', mode: 'screenshot' }, { ...opts, platform: 'win32' }),
    'tool_failed',
    /only runs on Linux hosts/,
  );
});

test('linux job on a non-Linux host exits 1 with tool_failed and the documented shape', (t) => {
  if (process.platform === 'linux') {
    t.skip('this host is Linux, so the backend would run');
    return;
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'shotkit-linux-cli-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const jobFile = path.join(dir, 'job.json');
  const outDir = path.join(dir, 'out');
  writeFileSync(jobFile, JSON.stringify({ id: 'lin', target: 'linux', mode: 'screenshot' }));
  const res = spawnSync(
    process.execPath,
    [CLI, 'run', '--job', jobFile, '--out', outDir, '--json'],
    { cwd: REPO, encoding: 'utf8', timeout: 30000, windowsHide: true },
  );
  assert.equal(res.error, undefined, `cli spawn failed: ${res.error}`);
  assert.equal(res.status, 1, `cli exit 1 (stderr: ${res.stderr})`);
  const out = JSON.parse(res.stdout);
  assert.equal(out.ok, false);
  assert.deepEqual(Object.keys(out.error).sort(), ['code', 'message', 'target']);
  assert.equal(out.error.code, 'tool_failed');
  assert.equal(out.error.target, 'linux');
  assert.deepEqual(out.artifacts, []);
  assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8')), out);
});
