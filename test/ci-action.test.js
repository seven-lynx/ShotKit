// Agent-conveniences step 03: the CI action installs a ShotKit release
// archive, runs a capture job or recipe, and uploads artifacts + manifest.
// Tests cover the action definition, archive resolution/install, and the run
// helper end to end against a local page.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { archiveExtension, findRoot, selectAsset } from '../scripts/ci-install.mjs';
import { parseArgs as parseRunArgs } from '../scripts/ci-run.mjs';
import { scratchDir } from './helpers/scratch.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(REPO, 'scripts', 'ci-install.mjs');
const RUN = path.join(REPO, 'scripts', 'ci-run.mjs');

function tmp() {
  return scratchDir('shotkit-ci-');
}

function runCliAsync(args, env = process.env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: REPO, env });
    let stdout = '';
    let stderr = '';
    const killer = setTimeout(() => {
      child.kill();
      reject(new Error(`command did not exit in 90s\nstderr: ${stderr}`));
    }, 90000);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('exit', (code) => {
      clearTimeout(killer);
      resolve({ code, stdout, stderr });
    });
  });
}

test('action.yml is a composite action that installs, runs, and uploads', () => {
  const text = readFileSync(path.join(REPO, 'action.yml'), 'utf8');
  assert.match(text, /^name: ShotKit Capture/m);
  assert.match(text, /using: ['"]?composite['"]?/);
  for (const input of [
    'job:',
    'recipe:',
    'url:',
    'device:',
    'duration-ms:',
    'out:',
    'version:',
    'archive-url:',
    'artifact-name:',
    'upload:',
  ]) {
    assert.ok(text.includes(`  ${input}`), `action names input ${input}`);
  }
  for (const output of ['root:', 'out:', 'manifest:']) {
    assert.ok(text.includes(`  ${output}`), `action names output ${output}`);
  }
  assert.match(text, /scripts\/ci-install\.mjs/);
  assert.match(text, /scripts\/ci-run\.mjs/);
  assert.match(text, /uses: actions\/upload-artifact@v4/);
  assert.match(text, /path: \$\{\{ inputs\.out \}\}/);
  assert.match(text, /name: \$\{\{ inputs\.artifact-name \}\}/);
  assert.match(text, /if-no-files-found: warn/);
});

test('examples/ci/shotkit-smoke.yml uses the action with a recipe and upload', () => {
  const text = readFileSync(path.join(REPO, 'examples', 'ci', 'shotkit-smoke.yml'), 'utf8');
  assert.match(text, /uses: seven-lynx\/shotkit@main/);
  assert.match(text, /recipe: ci-smoke/);
  assert.match(text, /url: https:\/\/example\.com\//);
  assert.match(text, /steps\.shotkit\.outputs\.manifest/);
});

test('ci-install archive helpers select OS assets and archive kinds', () => {
  assert.equal(archiveExtension('shotkit-1.0.0-windows.zip'), '.zip');
  assert.equal(archiveExtension('shotkit-1.0.0-linux.tar.gz'), '.tar.gz');
  assert.equal(archiveExtension('shotkit.tgz'), '.tgz');
  assert.equal(archiveExtension('checksums.txt'), '');

  const assets = [
    { name: 'shotkit-1.0.0-windows.zip' },
    { name: 'shotkit-1.0.0-linux.tar.gz' },
    { name: 'shotkit-1.0.0-macos.zip' },
    { name: 'checksums.txt' },
  ];
  assert.equal(selectAsset(assets, 'win32').name, 'shotkit-1.0.0-windows.zip');
  assert.equal(selectAsset(assets, 'linux').name, 'shotkit-1.0.0-linux.tar.gz');
  assert.equal(selectAsset(assets, 'darwin').name, 'shotkit-1.0.0-macos.zip');
  assert.equal(selectAsset([{ name: 'shotkit.zip' }], 'linux').name, 'shotkit.zip');
  assert.throws(() => selectAsset([{ name: 'checksums.txt' }], 'win32'), /no \.zip/);
  assert.throws(
    () => selectAsset([{ name: 'shotkit-windows.zip' }, { name: 'shotkit-linux.tar.gz' }], 'darwin'),
    /no release asset for darwin/,
  );
});

test('ci-install findRoot finds src/cli.js at the top or one folder down', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'empty'), { recursive: true });
  const nested = path.join(dir, 'nested');
  mkdirSync(path.join(nested, 'shotkit-1.0.0', 'src'), { recursive: true });
  writeFileSync(path.join(nested, 'shotkit-1.0.0', 'src', 'cli.js'), '');
  assert.equal(findRoot(nested), path.join(nested, 'shotkit-1.0.0'));
  assert.equal(findRoot(path.join(dir, 'empty')), '');
});

function makeZip(sourceDir, zipFile) {
  if (process.platform === 'win32') {
    const res = spawnSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${zipFile}' -Force`,
      ],
      { encoding: 'utf8' },
    );
    return res.status === 0;
  }
  const res = spawnSync('zip', ['-r', '-q', zipFile, '.'], { cwd: sourceDir, encoding: 'utf8' });
  return res.status === 0;
}

test('ci-install extracts a local release archive and reports its root', (t) => {
  const dir = tmp();
  const tree = path.join(dir, 'archive', 'shotkit-1.0.0');
  mkdirSync(path.join(tree, 'src'), { recursive: true });
  mkdirSync(path.join(tree, 'vendor'), { recursive: true });
  writeFileSync(path.join(tree, 'src', 'cli.js'), 'console.log("stub");\n');
  writeFileSync(path.join(tree, 'vendor', 'versions.json'), '{}\n');
  const zipFile = path.join(dir, 'shotkit-1.0.0-windows.zip');
  if (!makeZip(path.join(dir, 'archive'), zipFile)) {
    t.skip('no archive tool on this host');
    return;
  }
  const dest = path.join(dir, 'installed');
  const ghOut = path.join(dir, 'github-output.txt');
  writeFileSync(ghOut, '');
  const res = spawnSync(
    process.execPath,
    [INSTALL, '--archive-url', zipFile, '--dest', dest],
    { cwd: REPO, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: ghOut } },
  );
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /shotkit installed at /);
  const output = readFileSync(ghOut, 'utf8');
  const rootLine = output.split(/\r?\n/).find((line) => line.startsWith('root='));
  assert.ok(rootLine, 'root output is written');
  const root = rootLine.slice('root='.length);
  assert.equal(root, path.join(dest, 'shotkit-1.0.0'));
  assert.ok(existsSync(path.join(root, 'src', 'cli.js')));
  assert.ok(existsSync(path.join(root, 'vendor', 'versions.json')));
});

test('ci-install fails when the archive has no src/cli.js or file is missing', (t) => {
  const dir = tmp();
  const source = path.join(dir, 'bad');
  mkdirSync(source, { recursive: true });
  writeFileSync(path.join(source, 'README.md'), 'not shotkit\n');
  const zipFile = path.join(dir, 'bad.zip');
  if (!makeZip(source, zipFile)) {
    t.skip('no archive tool on this host');
    return;
  }
  const res = spawnSync(
    process.execPath,
    [INSTALL, '--archive-url', zipFile, '--dest', path.join(dir, 'out')],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(res.status, 1);
  assert.match(res.stderr, /did not contain src\/cli\.js/);

  const missing = spawnSync(
    process.execPath,
    [INSTALL, '--archive-url', path.join(dir, 'nope.zip'), '--dest', path.join(dir, 'out2')],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /archive not found/);
});

test('ci-run args parse job-or-recipe flags with empty strings as absent', () => {
  const flags = parseRunArgs([
    '--root', 'r',
    '--out', 'o',
    '--job', '',
    '--recipe', 'ci-smoke',
    '--url', 'https://example.com/',
    '--device', '',
    '--duration-ms', '2000',
  ]);
  assert.equal(flags.root, 'r');
  assert.equal(flags.job, '');
  assert.equal(flags.recipe, 'ci-smoke');
  assert.equal(flags['duration-ms'], '2000');
});

test('ci-run runs a recipe against the installed tree and writes outputs', async () => {
  const page = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end('<html><body><h1>shotkit ci action</h1></body></html>');
  });
  await new Promise((resolve) => page.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${page.address().port}/`;
  const dir = tmp();
  const out = path.join(dir, 'out');
  const ghOut = path.join(dir, 'github-output.txt');
  writeFileSync(ghOut, '');
  try {
    const res = await runCliAsync(
      [
        RUN,
        '--root', REPO,
        '--out', out,
        '--job', '',
        '--recipe', 'ci-smoke',
        '--url', url,
        '--device', '',
        '--duration-ms', '1000',
      ],
      { ...process.env, GITHUB_OUTPUT: ghOut },
    );
    assert.equal(res.code, 0, res.stderr);
    const manifest = JSON.parse(res.stdout);
    assert.equal(manifest.ok, true);
    assert.deepEqual(manifest.artifacts.map((artifact) => artifact.path).sort(), [
      'smoke-clip.webm',
      'smoke-still.png',
    ]);
    assert.ok(existsSync(path.join(out, 'manifest.json')));
    const output = readFileSync(ghOut, 'utf8');
    assert.ok(output.includes(`out=${out}`), 'out output is written');
    assert.ok(output.includes(`manifest=${path.join(out, 'manifest.json')}`), 'manifest output is written');
  } finally {
    await new Promise((resolve) => page.close(resolve));
  }
});

test('ci-run propagates usage failures and rejects a missing root', () => {
  const dir = tmp();
  const jobFile = path.join(dir, 'bad.json');
  writeFileSync(jobFile, JSON.stringify({ target: 'ios', mode: 'screenshot' }));
  const badJob = spawnSync(
    process.execPath,
    [RUN, '--root', REPO, '--out', path.join(dir, 'out'), '--job', jobFile],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(badJob.status, 2);
  const manifest = JSON.parse(badJob.stdout);
  assert.equal(manifest.ok, false);
  assert.equal(manifest.error.code, 'usage');

  const missingRoot = spawnSync(
    process.execPath,
    [RUN, '--root', path.join(dir, 'nope'), '--out', path.join(dir, 'out'), '--job', jobFile],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(missingRoot.status, 2);
  assert.match(missingRoot.stderr, /--root must point at an installed ShotKit tree/);

  const neither = spawnSync(
    process.execPath,
    [RUN, '--root', REPO, '--out', path.join(dir, 'out'), '--job', '', '--recipe', ''],
    { cwd: REPO, encoding: 'utf8' },
  );
  assert.equal(neither.status, 2);
  assert.match(neither.stderr, /pass --job <file> or --recipe <name> with --url/);
});
