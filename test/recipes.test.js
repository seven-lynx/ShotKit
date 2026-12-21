// Agent-conveniences step 01: recipe presets. A recipe prints a schemaVersion 1
// job document that the same parser validates; the ci-smoke preset is also run
// end to end against a local page so the preset is proven, not just spelled.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseJobDocument } from '../src/jobdoc.js';
import { RECIPE_NAMES } from '../src/recipes.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(REPO, 'src', 'cli.js');

function tmp() {
  return mkdtempSync(path.join(os.tmpdir(), 'shotkit-recipe-'));
}

function runCli(args) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 60000,
  });
  assert.equal(res.error, undefined, `cli spawn failed: ${res.error}`);
  return res;
}

function recipe(args) {
  const res = runCli(['recipe', ...args]);
  assert.equal(res.status, 0, `recipe failed: ${res.stderr}`);
  const doc = JSON.parse(res.stdout);
  assert.equal(doc.schemaVersion, 1);
  const parsed = parseJobDocument(res.stdout);
  assert.equal(parsed.multi, true, 'a recipe always emits a multi-job document');
  return doc;
}

function runCliAsync(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO });
    let stdout = '';
    let stderr = '';
    const killer = setTimeout(() => {
      child.kill();
      reject(new Error(`cli did not exit in 90s\nstderr: ${stderr}`));
    }, 90000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

test('recipes: the three presets are named', () => {
  assert.deepEqual([...RECIPE_NAMES].sort(), ['app-demo', 'article', 'ci-smoke']);
});

test('recipe article emits desktop full-page and mobile web stills', () => {
  const doc = recipe(['article', '--url', 'https://example.com/post']);
  assert.equal(doc.jobs.length, 2);
  for (const job of doc.jobs) {
    assert.equal(job.target, 'web');
    assert.equal(job.mode, 'screenshot');
    assert.equal(job.url, 'https://example.com/post');
  }
  const byId = Object.fromEntries(doc.jobs.map((job) => [job.id, job]));
  assert.deepEqual(byId['article-desktop'].viewport, { width: 1280, height: 800 });
  assert.equal(byId['article-desktop'].fullPage, true);
  assert.deepEqual(byId['article-mobile'].viewport, { width: 390, height: 844 });
  assert.equal(new Set(doc.jobs.map((job) => job.id)).size, doc.jobs.length);
});

test('recipe app-demo emits web still + clip and adds Android with --device', () => {
  const webOnly = recipe(['app-demo', '--url', 'https://example.com/app']);
  assert.deepEqual(webOnly.jobs.map((job) => `${job.target}/${job.mode}`), ['web/screenshot', 'web/record']);
  assert.equal(webOnly.jobs[1].durationMs, 5000);

  const withDevice = recipe([
    'app-demo',
    '--url', 'https://example.com/app',
    '--device', 'emulator-5554',
    '--duration', '1200',
  ]);
  assert.deepEqual(
    withDevice.jobs.map((job) => `${job.target}/${job.mode}`),
    ['web/screenshot', 'web/record', 'android/screenshot', 'android/record'],
  );
  const android = withDevice.jobs.filter((job) => job.target === 'android');
  assert.ok(android.every((job) => job.device === 'emulator-5554'));
  assert.equal(withDevice.jobs.find((job) => job.id === 'web-clip').durationMs, 1200);
  assert.equal(withDevice.jobs.find((job) => job.id === 'android-clip').durationMs, 1200);
});

test('recipe ci-smoke emits a web still and a short clip', () => {
  const doc = recipe(['ci-smoke', '--url', 'https://example.com/']);
  assert.deepEqual(doc.jobs.map((job) => `${job.target}/${job.mode}`), ['web/screenshot', 'web/record']);
  assert.equal(doc.jobs[1].durationMs, 3000);
  assert.deepEqual(doc.jobs[0].viewport, { width: 1280, height: 720 });

  const custom = recipe(['ci-smoke', '--url', 'https://example.com/', '--duration', '900']);
  assert.equal(custom.jobs[1].durationMs, 900);
});

const badRecipeCalls = [
  ['unknown recipe', ['article-screens', '--url', 'https://example.com/'], /unknown recipe/],
  ['missing recipe name', ['--url', 'https://example.com/'], /recipe name is required/],
  ['missing url', ['article'], /--url is required/],
  ['non-http url', ['article', '--url', 'ftp://example.com/'], /http\(s\) URL/],
  ['duration under minimum', ['ci-smoke', '--url', 'https://example.com/', '--duration', '50'], /between 100 and 15000/],
  ['duration over maximum', ['ci-smoke', '--url', 'https://example.com/', '--duration', '16000'], /between 100 and 15000/],
  ['non-numeric duration', ['ci-smoke', '--url', 'https://example.com/', '--duration', 'soon'], /positive integer/],
  ['device on article', ['article', '--url', 'https://example.com/', '--device', 'X'], /does not take --device/],
  ['duration on article', ['article', '--url', 'https://example.com/', '--duration', '1000'], /does not take --duration/],
  ['unknown flag', ['article', '--url', 'https://example.com/', '--full'], /unknown flag/],
  ['flag without value', ['article', '--url'], /requires a value/],
];

for (const [name, args, pattern] of badRecipeCalls) {
  test(`recipe usage: ${name} exits 2`, () => {
    const res = runCli(['recipe', ...args, '--json']);
    assert.equal(res.status, 2);
    const out = JSON.parse(res.stdout);
    assert.equal(out.ok, false);
    assert.equal(out.error.code, 'usage');
    assert.match(out.error.message, pattern);
  });
}

test('recipe ci-smoke runs end to end through the CLI into one manifest', async () => {
  const srv = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>shotkit recipe smoke</h1></body></html>');
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${srv.address().port}/`;
  try {
    const dir = tmp();
    const made = await runCliAsync(['recipe', 'ci-smoke', '--url', url, '--duration', '1000']);
    assert.equal(made.code, 0, made.stderr);
    const jobFile = path.join(dir, 'jobs.json');
    writeFileSync(jobFile, made.stdout);
    const outDir = path.join(dir, 'out');
    const res = await runCliAsync(['run', '--job', jobFile, '--out', outDir, '--json']);
    assert.equal(res.code, 0, res.stderr);
    const manifest = JSON.parse(res.stdout);
    assert.equal(manifest.ok, true);
    assert.deepEqual(manifest.artifacts.map((a) => a.path).sort(), ['smoke-clip.webm', 'smoke-still.png']);
    assert.ok(manifest.artifacts.every((a) => a.target === 'web'));
    assert.ok(existsSync(path.join(outDir, 'manifest.json')));
    assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, 'manifest.json'), 'utf8')), manifest);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});
