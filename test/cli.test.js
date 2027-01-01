// Frozen-contract tests (walking-skeleton step 01). These cover the parts of
// docs/plan.md that do not depend on a capture backend: usage errors (exit 2),
// the job-document rules, the failure shape written for exit 1, and the schema
// files themselves. Capture tests arrive with their backends.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');

function tmp() {
  return scratchDir('shotkit-');
}

function writeJob(dir, job) {
  const file = path.join(dir, 'job.json');
  writeFileSync(file, JSON.stringify(job, null, 2));
  return file;
}

function runCli(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 60000,
    ...opts,
  });
  assert.equal(res.error, undefined, `cli spawn failed: ${res.error}`);
  return res;
}

function jsonOut(res) {
  assert.doesNotThrow(() => JSON.parse(res.stdout), 'stdout must be exactly one JSON object');
  const parsed = JSON.parse(res.stdout);
  assert.equal(res.stdout.trim().split('\n').length, 1, 'stdout is a single line when --json');
  return parsed;
}

test('usage: no arguments exits 2', () => {
  const res = runCli([]);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /usage: shotkit run/);
});

test('usage: unknown command exits 2 with --json usage shape on stdout', () => {
  const res = runCli(['capture', '--json']);
  assert.equal(res.status, 2);
  const out = jsonOut(res);
  assert.equal(out.ok, false);
  assert.equal(out.error.code, 'usage');
  assert.match(out.error.message, /unknown command/);
});

test('usage: run without --job or --out exits 2', () => {
  const res = runCli(['run', '--json']);
  assert.equal(res.status, 2);
  assert.equal(jsonOut(res).error.code, 'usage');
});

test('usage: unknown flag exits 2', () => {
  const dir = tmp();
  const res = runCli(['run', '--job', writeJob(dir, { target: 'web', mode: 'screenshot', url: 'https://example.test/' }), '--out', dir, '--wat', '--json']);
  assert.equal(res.status, 2);
  assert.match(jsonOut(res).error.message, /unknown flag/);
});

test('usage: missing job file exits 2', () => {
  const dir = tmp();
  const res = runCli(['run', '--job', path.join(dir, 'nope.json'), '--out', dir, '--json']);
  assert.equal(res.status, 2);
  assert.match(jsonOut(res).error.message, /cannot read job file/);
});

test('usage: invalid JSON job file exits 2', () => {
  const dir = tmp();
  const file = path.join(dir, 'job.json');
  writeFileSync(file, '{not json');
  const res = runCli(['run', '--job', file, '--out', dir, '--json']);
  assert.equal(res.status, 2);
  assert.match(jsonOut(res).error.message, /not valid JSON/);
});

const badJobs = [
  ['unknown target', { target: 'ios', mode: 'screenshot' }, /target/],
  ['unknown mode', { target: 'web', mode: 'stream', url: 'https://example.test/' }, /mode/],
  ['web without url', { target: 'web', mode: 'screenshot' }, /url/],
  ['non-http url', { target: 'web', mode: 'screenshot', url: 'ftp://example.test/' }, /url/],
  ['android without device', { target: 'android', mode: 'screenshot' }, /device/],
  ['url on windows', { target: 'windows', mode: 'screenshot', url: 'https://example.test/' }, /not valid for target/],
  ['device on windows', { target: 'windows', mode: 'screenshot', device: 'XYZ' }, /not valid for target/],
  ['window on web', { target: 'web', mode: 'screenshot', url: 'https://example.test/', window: 'Notepad' }, /not valid for target/],
  ['window on android', { target: 'android', mode: 'screenshot', device: 'XYZ', window: 'Notepad' }, /not valid for target/],
  ['empty window on windows', { target: 'windows', mode: 'screenshot', window: '  ' }, /window/],
  ['zero display on windows', { target: 'windows', mode: 'screenshot', display: 0 }, /display/],
  ['non-integer display on windows', { target: 'windows', mode: 'screenshot', display: 1.5 }, /display/],
  ['url on linux', { target: 'linux', mode: 'screenshot', url: 'https://example.test/' }, /not valid for target/],
  ['device on linux', { target: 'linux', mode: 'screenshot', device: 'XYZ' }, /not valid for target/],
  ['empty window on linux', { target: 'linux', mode: 'screenshot', window: '  ' }, /window/],
  ['zero display on linux', { target: 'linux', mode: 'screenshot', display: 0 }, /display/],
  ['linux record without durationMs', { target: 'linux', mode: 'record' }, /durationMs/],
  ['linux record duration over 15000', { target: 'linux', mode: 'record', durationMs: 16000 }, /durationMs/],
  ['record without durationMs', { target: 'web', mode: 'record', url: 'https://example.test/' }, /durationMs/],
  ['windows record without durationMs', { target: 'windows', mode: 'record' }, /durationMs/],
  ['windows record duration over 15000', { target: 'windows', mode: 'record', durationMs: 16000 }, /durationMs/],
  ['record duration over 15000', { target: 'web', mode: 'record', url: 'https://example.test/', durationMs: 16000 }, /durationMs/],
  ['record duration under 100', { target: 'android', mode: 'record', device: 'XYZ', durationMs: 50 }, /durationMs/],
  ['non-integer duration', { target: 'web', mode: 'record', url: 'https://example.test/', durationMs: 1000.5 }, /durationMs/],
  ['duration on screenshot', { target: 'web', mode: 'screenshot', url: 'https://example.test/', durationMs: 5000 }, /durationMs/],
  ['unknown job field', { target: 'web', mode: 'screenshot', url: 'https://example.test/', codec: 'h264' }, /unknown job field/],
  ['web field on android', { target: 'android', mode: 'screenshot', device: 'XYZ', viewport: { width: 100, height: 100 } }, /not valid for target/],
  ['android field on web', { target: 'web', mode: 'screenshot', url: 'https://example.test/', device: 'XYZ' }, /not valid for target/],
  ['bad viewport', { target: 'web', mode: 'screenshot', url: 'https://example.test/', viewport: { width: 0, height: 100 } }, /viewport/],
  ['empty storageState', { target: 'web', mode: 'screenshot', url: 'https://example.test/', storageState: '' }, /storageState/],
];

for (const [name, job, pattern] of badJobs) {
  test(`job validation: ${name} exits 2`, () => {
    const dir = tmp();
    const res = runCli(['run', '--job', writeJob(dir, job), '--out', path.join(dir, 'out'), '--json']);
    assert.equal(res.status, 2);
    const out = jsonOut(res);
    assert.equal(out.ok, false);
    assert.equal(out.error.code, 'usage');
    assert.match(out.error.message, pattern);
  });
}

test('failure shape: a valid job whose target cannot be reached exits 1 with the documented error and an empty artifact list', () => {
  const dir = tmp();
  const job = { target: 'web', mode: 'screenshot', url: 'http://127.0.0.1:9/' };
  const res = runCli(['run', '--job', writeJob(dir, job), '--out', path.join(dir, 'out'), '--json']);
  assert.equal(res.status, 1);
  const out = jsonOut(res);
  assert.equal(out.ok, false);
  assert.deepEqual(Object.keys(out.error).sort(), ['code', 'message', 'target']);
  assert.ok(['target_unreachable', 'no_device', 'tool_failed'].includes(out.error.code), `code ${out.error.code} is a documented run-failure code`);
  assert.equal(out.error.target, 'web');
  assert.deepEqual(out.artifacts, []);
  const manifestFile = path.join(dir, 'out', 'manifest.json');
  assert.ok(existsSync(manifestFile), 'manifest.json written into --out even on failure');
  assert.deepEqual(JSON.parse(readFileSync(manifestFile, 'utf8')), out, 'stdout JSON equals the written manifest');
});

test('progress and logs go to stderr, never stdout, when --json', () => {
  const dir = tmp();
  const job = { target: 'android', mode: 'screenshot', device: 'NOPE' };
  const res = runCli(['run', '--job', writeJob(dir, job), '--out', path.join(dir, 'out'), '--json']);
  assert.match(res.stderr, /^shotkit: /, 'logs carry the shotkit prefix on stderr');
  jsonOut(res); // stdout already asserted to be one JSON object
});

// --- schema freeze -------------------------------------------------------

function loadSchema(name) {
  const file = path.join(REPO, 'schema', name);
  assert.ok(existsSync(file), `schema/${name} must be committed`);
  return JSON.parse(readFileSync(file, 'utf8'));
}

test('schema freeze: job.schema.json pins the contract the plan names', () => {
  const job = loadSchema('job.schema.json');
  assert.deepEqual([...job.required].sort(), ['mode', 'target']);
  assert.equal(job.additionalProperties, false);
  assert.deepEqual(job.properties.target.enum, ['web', 'android', 'windows', 'linux']);
  assert.deepEqual(job.properties.mode.enum, ['screenshot', 'record']);
  assert.equal(job.properties.durationMs.maximum, 15000);
  const requiredProps = new Set(Object.keys(job.properties));
  for (const field of ['url', 'device', 'storageState', 'viewport', 'fullPage', 'id', 'durationMs', 'window', 'display']) {
    assert.ok(requiredProps.has(field), `job schema names ${field}`);
  }
  assert.equal(job.properties.display.minimum, 1);
});

test('schema freeze: manifest.schema.json pins the manifest and artifact contract', () => {
  const manifest = loadSchema('manifest.schema.json');
  assert.equal(manifest.properties.schemaVersion.const, 1);
  for (const field of ['schemaVersion', 'ok', 'artifacts', 'warnings', 'error', 'tools']) {
    assert.ok(manifest.required.includes(field), `manifest requires ${field}`);
  }
  assert.deepEqual(
    [...manifest.properties.error.oneOf[1].properties.code.enum].sort(),
    ['no_device', 'target_unreachable', 'tool_failed', 'usage'],
  );
  const artifact = manifest.$defs.artifact;
  for (const field of ['path', 'kind', 'mime', 'bytes', 'sha256', 'target', 'createdAt', 'tool', 'toolVersion']) {
    assert.ok(artifact.required.includes(field), `artifact requires ${field}`);
  }
  assert.match(artifact.properties.sha256.pattern, /0-9a-f/);
  assert.deepEqual(artifact.properties.mime.enum, ['image/png', 'video/webm', 'video/mp4']);
  assert.equal(artifact.properties.window.type, 'string');
  assert.equal(artifact.properties.display.minimum, 1);
  assert.deepEqual([...artifact.properties.target.enum].sort(), ['android', 'linux', 'web', 'windows']);
  assert.deepEqual([...manifest.properties.error.oneOf[1].properties.target.enum].sort(), ['android', 'linux', 'web', 'windows']);
});
