// Agent-conveniences step 02: MCP stdio wrapper over the stable CLI and
// manifest. These drive a real server process with JSON-RPC lines, including
// one live web screenshot through shotkit_run and a manifest read-back.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(REPO, 'src', 'mcp-server.js');
const SCHEMA = JSON.parse(readFileSync(path.join(REPO, 'schema', 'manifest.schema.json'), 'utf8'));

function tmp() {
  return scratchDir('shotkit-mcp-test-');
}

function startServer() {
  const child = spawn(process.execPath, [SERVER], { cwd: REPO, stdio: ['pipe', 'pipe', 'pipe'] });
  let buffer = '';
  let stderr = '';
  const pending = new Map();
  let nextId = 1;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at !== -1; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line === '') continue;
      const message = JSON.parse(line);
      const waiter = pending.get(message.id);
      if (waiter !== undefined) {
        pending.delete(message.id);
        waiter.resolve(message);
      }
    }
  });
  child.stderr.on('data', (d) => { stderr += d; });
  function request(method, params) {
    const id = nextId;
    nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`no response to ${method} in 45s\nstderr: ${stderr}`));
      }, 45000);
      pending.set(id, {
        resolve: (message) => {
          clearTimeout(timer);
          resolve(message);
        },
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }
  function notify(method, params) {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }
  async function close() {
    child.stdin.end();
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill();
        resolve();
      }, 1000);
      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  return { request, notify, close, stderr: () => stderr };
}

function parseToolContent(result) {
  assert.ok(Array.isArray(result.content), 'tool result has content');
  assert.equal(result.content[0].type, 'text');
  return JSON.parse(result.content[0].text);
}

test('MCP initialize and tools/list describe the three wrapper tools', async () => {
  const srv = startServer();
  try {
    const init = await srv.request('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'shotkit-test', version: '1.0.0' },
    });
    assert.equal(init.result.protocolVersion, '2024-11-05');
    assert.equal(init.result.serverInfo.name, 'shotkit');
    const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    assert.equal(
      init.result.serverInfo.version,
      pkg.version,
      'serverInfo.version is the package.json version, not a literal',
    );
    assert.deepEqual(init.result.capabilities, { tools: {} });
    srv.notify('notifications/initialized', {});

    const list = await srv.request('tools/list', {});
    const tools = list.result.tools;
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'shotkit_manifest',
      'shotkit_recipe',
      'shotkit_run',
    ]);
    const run = tools.find((tool) => tool.name === 'shotkit_run');
    assert.deepEqual(run.inputSchema.required, ['out']);
    assert.ok(run.inputSchema.properties.jobFile);
    const recipe = tools.find((tool) => tool.name === 'shotkit_recipe');
    assert.deepEqual(recipe.inputSchema.properties.name.enum.sort(), ['app-demo', 'article', 'ci-smoke']);
  } finally {
    await srv.close();
  }
});

test('MCP shotkit_recipe returns a preset document or a tool error', async () => {
  const srv = startServer();
  try {
    const good = await srv.request('tools/call', {
      name: 'shotkit_recipe',
      arguments: { name: 'article', url: 'https://example.com/post' },
    });
    assert.equal(good.result.isError, false);
    const doc = parseToolContent(good.result);
    assert.equal(doc.schemaVersion, 1);
    assert.equal(doc.jobs.length, 2);
    assert.ok(doc.jobs.every((job) => job.target === 'web' && job.mode === 'screenshot'));
    assert.deepEqual(good.result.structuredContent, doc);

    const bad = await srv.request('tools/call', {
      name: 'shotkit_recipe',
      arguments: { name: 'nope', url: 'https://example.com/' },
    });
    assert.equal(bad.result.isError, true);
    const failure = parseToolContent(bad.result);
    assert.equal(failure.ok, false);
    assert.match(failure.error.message, /unknown recipe/);
  } finally {
    await srv.close();
  }
});

test('MCP shotkit_run captures a real page and shotkit_manifest reads it back', async () => {
  const page = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>shotkit mcp</h1></body></html>');
  });
  await new Promise((resolve) => page.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${page.address().port}/`;
  const srv = startServer();
  try {
    const outDir = path.join(tmp(), 'out');
    const run = await srv.request('tools/call', {
      name: 'shotkit_run',
      arguments: {
        job: {
          id: 'mcp-still',
          target: 'web',
          mode: 'screenshot',
          url,
          viewport: { width: 320, height: 240 },
        },
        out: outDir,
      },
    });
    assert.equal(run.result.isError, false);
    const manifest = parseToolContent(run.result);
    assert.equal(manifest.ok, true);
    assert.equal(manifest.artifacts.length, 1);
    assert.equal(manifest.artifacts[0].path, 'mcp-still.png');
    assert.equal(manifest.artifacts[0].target, 'web');
    assert.equal(manifest.artifacts[0].width, 320);
    assert.equal(manifest.artifacts[0].height, 240);
    assert.ok(existsSync(path.join(outDir, 'manifest.json')), 'manifest.json written to out');

    const read = await srv.request('tools/call', {
      name: 'shotkit_manifest',
      arguments: { out: outDir },
    });
    assert.equal(read.result.isError, false);
    const summary = parseToolContent(read.result);
    assert.equal(summary.schemaVersion, 1);
    assert.equal(summary.ok, true);
    assert.deepEqual(summary.artifacts.map((artifact) => artifact.path), ['mcp-still.png']);
    assert.equal(summary.tools.chromium !== undefined, true);
  } finally {
    await srv.close();
    await new Promise((resolve) => page.close(resolve));
  }
});

test('MCP shotkit_run surfaces a usage failure as isError with the CLI manifest', async () => {
  const srv = startServer();
  try {
    const res = await srv.request('tools/call', {
      name: 'shotkit_run',
      arguments: {
        job: { target: 'ios', mode: 'screenshot' },
        out: path.join(tmp(), 'out'),
      },
    });
    assert.equal(res.result.isError, true);
    const manifest = parseToolContent(res.result);
    assert.equal(manifest.ok, false);
    assert.equal(manifest.error.code, 'usage');
    assert.match(manifest.error.message, /target/);

    const noJob = await srv.request('tools/call', {
      name: 'shotkit_run',
      arguments: { out: path.join(tmp(), 'out') },
    });
    assert.equal(noJob.result.isError, true);
    assert.match(parseToolContent(noJob.result).error.message, /requires either/);

    const noOut = await srv.request('tools/call', {
      name: 'shotkit_run',
      arguments: { jobFile: path.join(tmp(), 'job.json') },
    });
    assert.equal(noOut.result.isError, true);

    const fromFile = path.join(tmp(), 'jobs.json');
    writeFileSync(fromFile, JSON.stringify({ target: 'ios', mode: 'screenshot' }));
    const fileRes = await srv.request('tools/call', {
      name: 'shotkit_run',
      arguments: { jobFile: fromFile, out: path.join(tmp(), 'out') },
    });
    assert.equal(fileRes.result.isError, true);
    assert.equal(parseToolContent(fileRes.result).error.code, 'usage');
  } finally {
    await srv.close();
  }
});

test('MCP unknown method and unknown tool return JSON-RPC errors', async () => {
  const srv = startServer();
  try {
    const method = await srv.request('no/such/method', {});
    assert.equal(method.error.code, -32601);
    const tool = await srv.request('tools/call', { name: 'nope', arguments: {} });
    assert.equal(tool.error.code, -32602);
    const badArgs = await srv.request('tools/call', { name: 'shotkit_run', arguments: [] });
    assert.equal(badArgs.error.code, -32602);
  } finally {
    await srv.close();
  }
});

// A manifest a run can really write: the pinned tool versions the CLI records,
// plus the encoder block successManifest adds whenever an artifact was encoded.
// schema/manifest.schema.json allows only a version string under tools, so a
// summary that hands a client `encoders` hands it a shape the contract forbids.
const RUN_TOOLS = {
  'playwright-core': '1.66.1',
  chromium: 'chromium-1194',
  ffmpeg: 'ffmpeg-1010',
  adb: '35.0.2',
  encoders: { 'video/webm': 'libvpx-vp9', 'video/mp4': 'libx264' },
};

test('MCP shotkit_manifest keeps only the version keys the manifest schema allows under tools', async () => {
  const outDir = tmp();
  writeFileSync(
    path.join(outDir, 'manifest.json'),
    `${JSON.stringify({
      schemaVersion: 1,
      job: { id: 'clip', target: 'web', mode: 'record', url: 'https://example.com/' },
      ok: true,
      artifacts: [],
      warnings: [],
      error: null,
      tools: RUN_TOOLS,
    })}\n`,
  );
  const srv = startServer();
  try {
    const read = await srv.request('tools/call', { name: 'shotkit_manifest', arguments: { out: outDir } });
    const summary = parseToolContent(read.result);
    assert.deepEqual(Object.keys(summary.tools).sort(), ['adb', 'chromium', 'ffmpeg', 'playwright-core']);
    assert.ok(
      Object.values(summary.tools).every((value) => typeof value === 'string'),
      'every tools value the summary keeps is a version string, as the schema states',
    );
    assert.match(SCHEMA.properties.tools.description, /versions/);
  } finally {
    await srv.close();
  }
});

// The artifact definition in schema/manifest.schema.json is the list of fields a
// caller may read. A still dropped `sha256` and a desktop still dropped the window
// it came from, so a summary left the caller reading manifest.json after all.
const ARTIFACT_PROPERTIES = Object.keys(SCHEMA.$defs.artifact.properties);

const WEB_STILL = {
  path: 'hero.png',
  kind: 'image',
  mime: 'image/png',
  bytes: 2048,
  sha256: 'a'.repeat(64),
  width: 1280,
  height: 800,
  target: 'web',
  jobId: 'hero',
  createdAt: '2026-12-31T00:00:00.000Z',
  tool: 'playwright-core',
  toolVersion: '1.66.1',
};

const DESKTOP_STILL = {
  path: 'app.png',
  kind: 'image',
  mime: 'image/png',
  bytes: 4096,
  sha256: 'b'.repeat(64),
  width: 1024,
  height: 768,
  target: 'windows',
  window: 'ShotKit - Notepad',
  display: 1,
  createdAt: '2026-12-31T00:00:01.000Z',
  tool: 'windows-capture.ps1',
  toolVersion: '10.0.26300',
};

test('MCP shotkit_manifest summarizes every artifact field the schema names', async () => {
  const outDir = tmp();
  writeFileSync(
    path.join(outDir, 'manifest.json'),
    `${JSON.stringify({
      schemaVersion: 1,
      jobs: [{ id: 'hero', target: 'web', mode: 'screenshot', url: 'https://example.com/' }],
      ok: true,
      artifacts: [WEB_STILL, DESKTOP_STILL],
      warnings: [],
      error: null,
      tools: { 'playwright-core': '1.66.1' },
    })}\n`,
  );
  const srv = startServer();
  try {
    const read = await srv.request('tools/call', { name: 'shotkit_manifest', arguments: { out: outDir } });
    const summary = parseToolContent(read.result);
    const [web, desktop] = summary.artifacts;
    for (const artifact of [web, desktop]) {
      for (const key of Object.keys(artifact)) {
        assert.ok(ARTIFACT_PROPERTIES.includes(key), `summary artifact key "${key}" is in the schema`);
      }
    }
    for (const key of Object.keys(WEB_STILL)) {
      assert.deepEqual(web[key], WEB_STILL[key], `web artifact carries ${key}`);
    }
    for (const key of Object.keys(DESKTOP_STILL)) {
      assert.deepEqual(desktop[key], DESKTOP_STILL[key], `desktop artifact carries ${key}`);
    }
    assert.equal(web.durationMs, undefined, 'a still carries no durationMs');
    assert.equal(web.window, undefined, 'a web still carries no window');
    assert.equal(desktop.sha256, DESKTOP_STILL.sha256, 'a desktop still carries the checksum of its bytes');
  } finally {
    await srv.close();
  }
});

// failureManifest always writes `target`, and a document the CLI could not parse has
// no job to name, so the value is undefined and JSON drops it on the wire. The
// schema allows target only as one of its four targets.
const ERROR_PROPERTIES = Object.keys(SCHEMA.properties.error.oneOf[1].properties);
const ERROR_TARGETS = SCHEMA.properties.error.oneOf[1].properties.target.enum;

test('MCP shotkit_manifest drops an error target the schema has no value for', async () => {
  const outDir = tmp();
  const cli = spawn(process.execPath, [path.join(REPO, 'src', 'cli.js'), 'run', '--job', path.join(tmp(), 'jobs.json'), '--out', outDir, '--json'], { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  cli.stdout.setEncoding('utf8');
  cli.stdout.on('data', (chunk) => { stdout += chunk; });
  const exit = await new Promise((resolve) => cli.once('close', resolve));
  assert.equal(exit, 2, 'a job file that does not exist is a usage error');
  const usage = JSON.parse(stdout);
  assert.equal(usage.error.code, 'usage');
  assert.equal('target' in usage.error, false, 'the CLI writes no target here, and JSON keeps the key with no value');

  writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(usage)}\n`);
  const srv = startServer();
  try {
    const read = await srv.request('tools/call', { name: 'shotkit_manifest', arguments: { out: outDir } });
    const summary = parseToolContent(read.result);
    assert.equal(read.result.isError, true);
    const required = SCHEMA.properties.error.oneOf[1].required.slice().sort();
    assert.deepEqual(Object.keys(summary.error).sort(), required, 'the summary carries every key the schema requires and no other');
    for (const [key, value] of Object.entries(summary.error)) {
      assert.notEqual(value, undefined, `summary error keeps no undefined ${key}`);
    }
    if ('target' in summary.error) assert.ok(ERROR_TARGETS.includes(summary.error.target));

    const withTarget = tmp();
    writeFileSync(path.join(withTarget, 'manifest.json'), `${JSON.stringify({
      schemaVersion: 1,
      ok: false,
      artifacts: [],
      warnings: [],
      error: { code: 'target_unreachable', message: 'the page did not answer', target: 'web' },
      tools: {},
    })}\n`);
    const kept = await srv.request('tools/call', { name: 'shotkit_manifest', arguments: { out: withTarget } });
    assert.equal(parseToolContent(kept.result).error.target, 'web', 'a target the schema names survives');
  } finally {
    await srv.close();
  }
});

test('MCP initialize answers with the instructions the server declares', async () => {
  const source = readFileSync(path.join(REPO, 'src', 'mcp-server.js'), 'utf8');
  assert.match(source, /const INSTRUCTIONS =/, 'the server declares one INSTRUCTIONS constant');
  const srv = startServer();
  try {
    const init = await srv.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'shotkit-test', version: '1.0.0' },
    });
    const instructions = init.result.instructions;
    assert.equal(typeof instructions, 'string', 'the initialize result carries instructions');
    assert.match(instructions, /exit 1/i, 'a client reads what exit 1 means before it calls a tool');
    assert.match(instructions, /exit 2/i, 'a client reads what exit 2 means before it calls a tool');
    assert.match(instructions, /schema\/manifest\.schema\.json/, 'a client is told the summary is a projection of the schema');
    assert.match(instructions, /shotkit_manifest returns a summary/, 'the two manifest calls are told apart');
    const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    assert.equal(init.result.serverInfo.version, pkg.version);
  } finally {
    await srv.close();
  }
});
