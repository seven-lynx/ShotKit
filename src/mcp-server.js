#!/usr/bin/env node
// Minimal MCP stdio server over the stable ShotKit CLI and manifest.
// No capture logic lives here: shotkit_run spawns `src/cli.js run --json`,
// shotkit_recipe calls the same preset builder as `shotkit recipe`, and
// shotkit_manifest reads a manifest.json written by a run. stdout carries only
// JSON-RPC messages; diagnostics go to stderr.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildRecipe, RECIPE_NAMES } from './recipes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'src', 'cli.js');
// The advertised version is the package's own, read at startup, so a client that
// connects to a release is told that release's version and never a stale literal.
const PKG = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
// schema/manifest.schema.json is the frozen contract, so the summary's field list is
// read from it: a field the schema names survives, a field it does not is not invented.
const MANIFEST_SCHEMA = JSON.parse(readFileSync(path.join(ROOT, 'schema', 'manifest.schema.json'), 'utf8'));
const ARTIFACT_FIELDS = Object.keys(MANIFEST_SCHEMA.$defs.artifact.properties);
const SERVER_INFO = { name: 'shotkit', version: PKG.version };
const SUPPORTED_PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INSTRUCTIONS =
  'ShotKit captures web pages, Android devices, and desktop windows/displays into a local ' +
  'directory and returns a schemaVersion 1 JSON manifest. Use shotkit_run to capture, ' +
  'shotkit_recipe to build a preset job document, and shotkit_manifest to summarize an ' +
  'output directory after a run. shotkit_run returns the CLI manifest unedited; ' +
  'shotkit_manifest returns a summary projected onto schema/manifest.schema.json, so ' +
  'every artifact field that schema names is there and no field it does not name is. ' +
  'Exit 1 is a documented capture failure in the manifest; exit 2 is a usage error.';

export const TOOLS = [
  {
    name: 'shotkit_run',
    description:
      'Run a ShotKit capture job through the local CLI (shotkit run --json) and return the manifest. ' +
      'Pass either jobFile or an inline job object (a CaptureJob or a multi-job document ' +
      '{schemaVersion:1,jobs:[...]}). Artifacts and manifest.json are written into out.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        job: {
          type: 'object',
          description: 'A CaptureJob or multi-job document. Ignored when jobFile is given.',
        },
        jobFile: {
          type: 'string',
          description: 'Path to an existing job JSON file; wins over job.',
        },
        out: {
          type: 'string',
          description: 'Output directory for artifacts and manifest.json.',
        },
      },
      required: ['out'],
    },
  },
  {
    name: 'shotkit_recipe',
    description:
      'Build a ShotKit recipe preset as a schemaVersion 1 job document without capturing. ' +
      'Presets: article (web desktop full-page + mobile stills), app-demo (web still + clip, ' +
      'plus Android still + clip with device), ci-smoke (web still + short clip).',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        name: { type: 'string', enum: [...RECIPE_NAMES] },
        url: { type: 'string', description: 'http(s) URL to capture.' },
        device: { type: 'string', description: 'Android adb serial for app-demo.' },
        durationMs: {
          type: 'integer',
          minimum: 100,
          maximum: 15000,
          description: 'Clip length for app-demo or ci-smoke.',
        },
      },
      required: ['name', 'url'],
    },
  },
  {
    name: 'shotkit_manifest',
    description:
      'Read a ShotKit manifest.json (an output directory or a manifest file path) and return ' +
      'its ok flag, artifacts summary, error, warnings, and tool versions.',
    inputSchema: {
      type: 'object',
      additionalProperties: false,
      properties: {
        out: {
          type: 'string',
          description: 'Output directory containing manifest.json, or a path to a manifest file.',
        },
      },
      required: ['out'],
    },
  },
];

// schema/manifest.schema.json allows only a version string under tools, so a run
// that encoded a clip adds `encoders` there and the summary must not pass it on.
function toolVersions(tools) {
  if (tools === null || typeof tools !== 'object' || Array.isArray(tools)) return {};
  const versions = {};
  for (const [name, value] of Object.entries(tools)) {
    if (typeof value === 'string') versions[name] = value;
  }
  return versions;
}

function toolTextResult(payload, isError = false) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    isError,
  };
}

function errorResult(message) {
  return toolTextResult({ ok: false, error: { code: 'tool_failed', message } }, true);
}

function runCli(args, cwd) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (cause) => {
      resolve({ exit: 127, stdout, stderr: `${stderr}${cause.message}`, manifest: null });
    });
    child.on('close', (code) => {
      let manifest = null;
      try {
        manifest = JSON.parse(stdout);
      } catch {
        manifest = null;
      }
      resolve({ exit: code ?? 127, stdout, stderr, manifest });
    });
  });
}

async function runTool(args = {}, { cwd = process.cwd() } = {}) {
  const out = args.out;
  if (typeof out !== 'string' || out === '') {
    return errorResult('shotkit_run requires an "out" directory string');
  }
  let tempDir;
  let jobFile;
  if (args.jobFile !== undefined) {
    if (typeof args.jobFile !== 'string' || args.jobFile === '') {
      return errorResult('shotkit_run "jobFile" must be a non-empty path string');
    }
    jobFile = path.resolve(cwd, args.jobFile);
  } else if (args.job !== undefined) {
    if (args.job === null || typeof args.job !== 'object' || Array.isArray(args.job)) {
      return errorResult('shotkit_run "job" must be a CaptureJob or multi-job object');
    }
    tempDir = mkdtempSync(path.join(os.tmpdir(), 'shotkit-mcp-'));
    jobFile = path.join(tempDir, 'job.json');
    writeFileSync(jobFile, JSON.stringify(args.job));
  } else {
    return errorResult('shotkit_run requires either "job" or "jobFile"');
  }

  try {
    const outDir = path.resolve(cwd, out);
    const res = await runCli(['run', '--job', jobFile, '--out', outDir, '--json'], cwd);
    if (res.manifest !== null) {
      return toolTextResult(res.manifest, res.exit !== 0);
    }
    const message = res.stderr.trim() === '' ? `shotkit exited ${res.exit} with no JSON manifest` : res.stderr.trim();
    return errorResult(message);
  } finally {
    if (tempDir !== undefined) rmSync(tempDir, { recursive: true, force: true });
  }
}

function recipeTool(args = {}) {
  try {
    const document = buildRecipe(args.name, {
      url: args.url,
      device: args.device,
      durationMs: args.durationMs,
    });
    return toolTextResult(document, false);
  } catch (cause) {
    return errorResult(cause?.message ?? String(cause));
  }
}

// The schema allows three keys under error, and `target` only as one of the four
// targets. A failure the CLI wrote without a job carries no target at all, so the
// key is left out rather than handed on with a value JSON drops.
const ERROR_FIELDS = Object.keys(MANIFEST_SCHEMA.properties.error.oneOf[1].properties);
const ERROR_TARGETS = MANIFEST_SCHEMA.properties.error.oneOf[1].properties.target.enum;

function errorSummary(error) {
  if (error === null || typeof error !== 'object') return null;
  const summary = {};
  for (const field of ERROR_FIELDS) {
    if (error[field] === undefined) continue;
    if (field === 'target' && !ERROR_TARGETS.includes(error[field])) continue;
    summary[field] = error[field];
  }
  return summary;
}

// One artifact, projected onto the properties the schema's artifact definition
// names. A field the artifact does not carry is left out rather than written as
// undefined, so an image keeps width and height and a web still keeps no window.
function artifactSummary(artifact) {
  const summary = {};
  for (const field of ARTIFACT_FIELDS) {
    if (artifact[field] !== undefined) summary[field] = artifact[field];
  }
  return summary;
}

function manifestTool(args = {}, { cwd = process.cwd() } = {}) {
  if (typeof args.out !== 'string' || args.out === '') {
    return errorResult('shotkit_manifest requires an "out" directory or manifest path');
  }
  try {
    const target = path.resolve(cwd, args.out);
    const file = statSync(target).isDirectory() ? path.join(target, 'manifest.json') : target;
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    if (
      manifest === null ||
      typeof manifest !== 'object' ||
      manifest.schemaVersion !== 1 ||
      typeof manifest.ok !== 'boolean' ||
      !Array.isArray(manifest.artifacts)
    ) {
      return errorResult(`${file} is not a schemaVersion 1 ShotKit manifest`);
    }
    const summary = {
      schemaVersion: manifest.schemaVersion,
      ok: manifest.ok,
      artifacts: manifest.artifacts.map(artifactSummary),
      warnings: Array.isArray(manifest.warnings) ? manifest.warnings : [],
      error: errorSummary(manifest.error ?? null),
      tools: toolVersions(manifest.tools),
    };
    return toolTextResult(summary, manifest.ok !== true);
  } catch (cause) {
    return errorResult(`cannot read manifest: ${cause?.message ?? cause}`);
  }
}

/**
 * Dispatch one JSON-RPC message. Returns the response object, or null for a
 * notification. Exported so the transport can stay a thin stdio loop.
 */
export async function handleMessage(message, deps = {}) {
  if (message === null || typeof message !== 'object' || message.jsonrpc !== '2.0') {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'invalid JSON-RPC request' } };
  }
  const { id, method, params } = message;
  const isNotification = id === undefined;
  if (typeof method !== 'string') {
    if (isNotification) return null;
    return { jsonrpc: '2.0', id, error: { code: -32600, message: 'missing method' } };
  }

  if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
    return null;
  }
  if (method === 'initialize') {
    const requested = params?.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested) ? requested : SUPPORTED_PROTOCOLS[0];
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      },
    };
  }
  if (method === 'ping') {
    return isNotification ? null : { jsonrpc: '2.0', id, result: {} };
  }
  if (method === 'tools/list') {
    return isNotification ? null : { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  }
  if (method === 'tools/call') {
    if (isNotification) return null;
    const name = params?.name;
    const args = params?.arguments ?? {};
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      return { jsonrpc: '2.0', id, error: { code: -32602, message: 'tool arguments must be an object' } };
    }
    const cwd = deps.cwd ?? process.cwd();
    let result;
    if (name === 'shotkit_run') result = await runTool(args, { cwd });
    else if (name === 'shotkit_recipe') result = recipeTool(args);
    else if (name === 'shotkit_manifest') result = manifestTool(args, { cwd });
    else return { jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool "${name}"` } };
    return { jsonrpc: '2.0', id, result };
  }
  if (isNotification) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

export function startStdioServer({ input = process.stdin, output = process.stdout } = {}) {
  let buffer = '';
  let chain = Promise.resolve();
  const send = (message) => {
    if (message !== null) output.write(`${JSON.stringify(message)}\n`);
  };
  const handleLine = async (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } });
      return;
    }
    try {
      send(await handleMessage(message));
    } catch (cause) {
      process.stderr.write(`shotkit-mcp: ${cause?.stack ?? cause}\n`);
      if (message?.id !== undefined) {
        send({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'internal error' } });
      }
    }
  };
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    for (let at = buffer.indexOf('\n'); at !== -1; at = buffer.indexOf('\n')) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (line !== '') chain = chain.then(() => handleLine(line));
    }
  });
  input.on('end', () => {
    const rest = buffer.trim();
    if (rest !== '') chain = chain.then(() => handleLine(rest));
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  startStdioServer();
}
