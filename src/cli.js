#!/usr/bin/env node
// shotkit run --job <job.json> --out <dir> [--json]
//
// Contract (docs/plan.md, frozen in schema/):
// - exit 0: capture succeeded, manifest.json written into --out.
// - exit 1: target or tool failure; stdout/manifest carry
//   {"ok":false,"error":{"code","message","target"}} and claim no artifacts.
// - exit 2: command-line or job-document usage error.
// - With --json, stdout is exactly one JSON object; all logs go to stderr.
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { CaptureError } from './errors.js';
import { UsageError, parseJobDocument } from './jobdoc.js';
import { failureManifest, successManifest, usageFailure } from './manifest.js';
import { captureWeb } from './backends/web.js';
import { captureAndroid } from './backends/android.js';
import { captureWindows } from './backends/windows.js';
import { captureLinux } from './backends/linux.js';
import { buildRecipe } from './recipes.js';

const CAPTURE = {
  web: captureWeb,
  android: captureAndroid,
  windows: captureWindows,
  linux: captureLinux,
};

const USAGE_TEXT =
  'usage: shotkit run --job <job.json> --out <dir> [--json]\n' +
  '       shotkit recipe <article|app-demo|ci-smoke> --url <url> [--device <serial>] [--duration <ms>]';

function parseRunArgs(rest) {
  const flags = { json: false };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--job' || arg === '--out') {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} requires a value`);
      }
      flags[arg.slice(2)] = value;
      i += 1;
    } else {
      throw new UsageError(`unknown flag "${arg}". ${USAGE_TEXT}`);
    }
  }
  if (flags.job === undefined) throw new UsageError(`--job is required. ${USAGE_TEXT}`);
  if (flags.out === undefined) throw new UsageError(`--out is required. ${USAGE_TEXT}`);
  return flags;
}

function parseRecipeArgs(rest) {
  let name;
  const flags = { json: false };
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--json') {
      flags.json = true;
    } else if (arg === '--url' || arg === '--device' || arg === '--duration') {
      const value = rest[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} requires a value`);
      }
      if (arg === '--duration') {
        if (!/^\d+$/.test(value)) {
          throw new UsageError('--duration must be a positive integer in milliseconds');
        }
        flags.durationMs = Number(value);
      } else {
        flags[arg.slice(2)] = value;
      }
      i += 1;
    } else if (arg.startsWith('--')) {
      throw new UsageError(`unknown flag "${arg}". ${USAGE_TEXT}`);
    } else if (name === undefined) {
      name = arg;
    } else {
      throw new UsageError(`unexpected argument "${arg}". ${USAGE_TEXT}`);
    }
  }
  if (name === undefined) throw new UsageError(`recipe name is required. ${USAGE_TEXT}`);
  if (flags.url === undefined) throw new UsageError(`--url is required. ${USAGE_TEXT}`);
  return { name, url: flags.url, device: flags.device, durationMs: flags.durationMs, json: flags.json };
}

function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (command === undefined) {
    throw new UsageError(`missing command. ${USAGE_TEXT}`);
  }
  if (command === '--help' || command === '-h' || rest.includes('--help') || rest.includes('-h')) {
    return { command: 'help', help: true };
  }
  if (command === 'run') {
    return { command: 'run', help: false, ...parseRunArgs(rest) };
  }
  if (command === 'recipe') {
    return { command: 'recipe', help: false, ...parseRecipeArgs(rest) };
  }
  throw new UsageError(`unknown command "${command}". ${USAGE_TEXT}`);
}

function log(message) {
  process.stderr.write(`shotkit: ${message}\n`);
}

async function run(flags) {
  let jobs;
  let multi = false;
  try {
    let text;
    try {
      text = readFileSync(flags.job, 'utf8');
    } catch (cause) {
      throw new UsageError(`cannot read job file "${flags.job}": ${cause.message}`);
    }
    ({ jobs, multi } = parseJobDocument(text));

    const outDir = path.resolve(flags.out);
    try {
      if (statSync(outDir).isFile()) {
        throw new UsageError(`--out "${flags.out}" is a file, not a directory`);
      }
    } catch (cause) {
      if (cause instanceof UsageError) throw cause;
      // missing: created below
    }
    mkdirSync(outDir, { recursive: true });

    const artifacts = [];
    const warnings = [];
    const tools = {};
    for (const one of jobs) {
      log(`running ${one.target}/${one.mode}${one.id ? ` job "${one.id}"` : ''} -> ${outDir}`);
      const capture = CAPTURE[one.target];
      let result;
      try {
        result = await capture(one, { outDir, log });
      } catch (cause) {
        if (cause instanceof CaptureError) throw cause;
        // A backend crash is still a run failure, not a stack trace on stdout.
        throw new CaptureError(
          'tool_failed',
          `${one.target} capture backend crashed: ${cause?.message ?? cause}`,
          one.target,
        );
      }
      artifacts.push(...result.artifacts);
      warnings.push(...(result.warnings ?? []));
      Object.assign(tools, result.tools ?? {});
    }

    const manifest = successManifest({ jobs, multi, artifacts, warnings, tools });
    writeFileSync(path.join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    return { manifest, ok: true };
  } catch (cause) {
    if (cause instanceof CaptureError) {
      const manifest = failureManifest({
        jobs,
        multi,
        code: cause.code,
        message: cause.message,
        target: cause.target,
      });
      // The out directory may not exist if resolution failed early; create it
      // so the failure manifest is always where the caller pointed --out.
      mkdirSync(path.resolve(flags.out), { recursive: true });
      writeFileSync(path.join(path.resolve(flags.out), 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
      return { manifest, ok: false };
    }
    throw cause;
  }
}

async function main(argv) {
  try {
    const flags = parseArgs(argv);
    if (flags.help) {
      process.stdout.write(`${USAGE_TEXT}\n`);
      return 0;
    }
    if (flags.command === 'recipe') {
      const document = buildRecipe(flags.name, {
        url: flags.url,
        device: flags.device,
        durationMs: flags.durationMs,
      });
      process.stdout.write(`${JSON.stringify(document, null, 2)}\n`);
      return 0;
    }
    const { manifest, ok } = await run(flags);
    if (flagsJson(argv)) {
      process.stdout.write(`${JSON.stringify(manifest)}\n`);
    } else {
      process.stdout.write(`${ok ? 'ok' : 'failed'}: ${manifest.artifacts.length} artifact(s), manifest in --out\n`);
    }
    return ok ? 0 : 1;
  } catch (cause) {
    if (cause instanceof UsageError) {
      if (flagsJson(argv)) {
        process.stdout.write(`${JSON.stringify(usageFailure(cause.message))}\n`);
      } else {
        process.stderr.write(`shotkit: ${cause.message}\n${USAGE_TEXT}\n`);
      }
      return 2;
    }
    throw cause;
  }
}

function flagsJson(argv) {
  return argv.includes('--json');
}

// Only execute as an entry point so tests can import helpers later if needed.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2))
    .then((code) => process.exit(code))
    .catch((cause) => {
      process.stderr.write(`shotkit: unexpected failure: ${cause?.stack ?? cause}\n`);
      process.exit(1);
    });
}
