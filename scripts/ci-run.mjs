#!/usr/bin/env node
// Run a capture through an installed ShotKit tree for the CI action.
// Accepts either --job <job.json> or --recipe <name> --url <url> (optionally
// --device and --duration-ms), invokes the installed CLI with --json, keeps
// its stdout/stderr and exit code, and reports out/manifest via GITHUB_OUTPUT.
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function fail(message, code = 2) {
  const error = new Error(message);
  error.exitCode = code;
  throw error;
}

export function parseArgs(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) fail(`unexpected argument "${arg}"`);
    const value = argv[i + 1];
    if (value === undefined) fail(`${arg} requires a value`);
    flags[arg.slice(2)] = value;
    i += 1;
  }
  return flags;
}

function appendGitHubOutput(values) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}\n`);
  writeFileSync(file, lines.join(''), { flag: 'a' });
}

export function run(flags, { cwd = process.cwd() } = {}) {
  const root = path.resolve(cwd, flags.root ?? '');
  const cli = path.join(root, 'src', 'cli.js');
  if (flags.root === undefined || !existsSync(cli)) {
    fail(`--root must point at an installed ShotKit tree containing src/cli.js (got "${flags.root ?? ''}")`);
  }
  const out = path.resolve(cwd, flags.out || 'shotkit-out');
  const job = flags.job !== undefined && flags.job !== '' ? flags.job : undefined;
  const recipe = flags.recipe !== undefined && flags.recipe !== '' ? flags.recipe : undefined;
  if (job !== undefined && recipe !== undefined) fail('pass either --job or --recipe, not both');
  if (job === undefined && recipe === undefined) fail('pass --job <file> or --recipe <name> with --url');

  let jobFile;
  let tempFile;
  try {
    if (recipe !== undefined) {
      const recipeArgs = [cli, 'recipe', recipe, '--url', flags.url ?? ''];
      if (flags.device !== undefined && flags.device !== '') recipeArgs.push('--device', flags.device);
      if (flags['duration-ms'] !== undefined && flags['duration-ms'] !== '') {
        recipeArgs.push('--duration', flags['duration-ms']);
      }
      const made = spawnSync(process.execPath, recipeArgs, { cwd, encoding: 'utf8' });
      if (made.error) fail(`cannot run ${cli}: ${made.error.message}`);
      if (made.status !== 0) {
        if (made.stderr) process.stderr.write(made.stderr);
        if (made.stdout) process.stderr.write(made.stdout);
        fail(`recipe "${recipe}" failed with exit ${made.status ?? 1}`, made.status ?? 1);
      }
      tempFile = path.join(os.tmpdir(), `shotkit-ci-${process.pid}-${Date.now()}.json`);
      writeFileSync(tempFile, made.stdout);
      jobFile = tempFile;
    } else {
      jobFile = path.resolve(cwd, job);
    }

    const result = spawnSync(
      process.execPath,
      [cli, 'run', '--job', jobFile, '--out', out, '--json'],
      { cwd, encoding: 'utf8' },
    );
    if (result.error) fail(`cannot run ${cli}: ${result.error.message}`);
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    appendGitHubOutput({ out, manifest: path.join(out, 'manifest.json') });
    process.stderr.write(`shotkit-ci: manifest ${path.join(out, 'manifest.json')}\n`);
    if (result.status !== 0) process.exitCode = result.status ?? 1;
  } finally {
    if (tempFile !== undefined) rmSync(tempFile, { force: true });
  }
}

async function main() {
  try {
    run(parseArgs(process.argv.slice(2)));
  } catch (cause) {
    process.stderr.write(`ci-run: ${cause?.message ?? cause}\n`);
    process.exitCode = cause?.exitCode ?? 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
