// Job-document loading and validation. Everything here answers one question:
// is this a job ShotKit promises to run? A "no" is a usage error (exit 2),
// never a capture failure (exit 1). The rules mirror schema/job.schema.json.

export const MAX_DURATION_MS = 15000;
export const MIN_DURATION_MS = 100;

const JOB_KEYS = new Set([
  'id',
  'target',
  'mode',
  'url',
  'durationMs',
  'viewport',
  'fullPage',
  'storageState',
  'device',
  'window',
  'display',
]);

const WEB_KEYS = new Set(['id', 'target', 'mode', 'url', 'durationMs', 'viewport', 'fullPage', 'storageState']);
const ANDROID_KEYS = new Set(['id', 'target', 'mode', 'durationMs', 'device']);
const DESKTOP_KEYS = new Set(['id', 'target', 'mode', 'durationMs', 'window', 'display']);

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

export const SCHEMA_VERSION = 1;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateJob(job) {
  if (!isPlainObject(job)) {
    throw new UsageError('job must be a JSON object');
  }
  for (const key of Object.keys(job)) {
    if (!JOB_KEYS.has(key)) {
      throw new UsageError(`unknown job field "${key}"`);
    }
  }
  if (job.target !== 'web' && job.target !== 'android' && job.target !== 'windows' && job.target !== 'linux') {
    throw new UsageError('job.target must be "web", "android", "windows", or "linux"');
  }
  if (job.mode !== 'screenshot' && job.mode !== 'record') {
    throw new UsageError('job.mode must be "screenshot" or "record"');
  }
  if (job.id !== undefined && (typeof job.id !== 'string' || job.id === '')) {
    throw new UsageError('job.id must be a non-empty string');
  }

  const allowed = job.target === 'web' ? WEB_KEYS : job.target === 'android' ? ANDROID_KEYS : DESKTOP_KEYS;
  for (const key of Object.keys(job)) {
    if (!allowed.has(key)) {
      throw new UsageError(`job field "${key}" is not valid for target "${job.target}"`);
    }
  }

  if (job.target === 'web') {
    if (typeof job.url !== 'string' || !/^https?:\/\//.test(job.url)) {
      throw new UsageError('web job.url must be an http(s) URL');
    }
    if (job.viewport !== undefined) {
      if (
        !isPlainObject(job.viewport) ||
        !Number.isInteger(job.viewport.width) ||
        !Number.isInteger(job.viewport.height) ||
        job.viewport.width < 1 ||
        job.viewport.height < 1
      ) {
        throw new UsageError('job.viewport must be { width, height } with positive integers');
      }
    }
    if (job.fullPage !== undefined && typeof job.fullPage !== 'boolean') {
      throw new UsageError('job.fullPage must be a boolean');
    }
    if (job.storageState !== undefined && (typeof job.storageState !== 'string' || job.storageState === '')) {
      throw new UsageError('job.storageState must be a non-empty path string');
    }
  }

  if (job.target === 'android') {
    if (typeof job.device !== 'string' || job.device === '') {
      throw new UsageError('android job.device must be a non-empty adb serial');
    }
  }

  if (job.target === 'windows' || job.target === 'linux') {
    if (job.window !== undefined && (typeof job.window !== 'string' || job.window.trim() === '')) {
      throw new UsageError(`${job.target} job.window must be a non-empty title match`);
    }
    if (job.display !== undefined && (!Number.isInteger(job.display) || job.display < 1)) {
      throw new UsageError(`${job.target} job.display must be an integer of at least 1`);
    }
  }

  if (job.mode === 'record') {
    if (!Number.isInteger(job.durationMs) || job.durationMs < MIN_DURATION_MS || job.durationMs > MAX_DURATION_MS) {
      throw new UsageError(`record job.durationMs must be an integer between ${MIN_DURATION_MS} and ${MAX_DURATION_MS}`);
    }
  } else if (job.durationMs !== undefined) {
    throw new UsageError('job.durationMs is only valid for mode "record"');
  }
}

/**
 * Parse and validate the JSON text of a job file. Accepts one CaptureJob
 * object or a job document { schemaVersion: 1, jobs: [ ... ] }.
 * Returns { jobs: [...], multi: boolean }.
 * @throws {UsageError} on anything the caller must fix before running.
 */
export function parseJobDocument(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (cause) {
    throw new UsageError(`job file is not valid JSON: ${cause.message}`);
  }
  if (isPlainObject(parsed) && parsed.jobs !== undefined) {
    if (parsed.schemaVersion !== SCHEMA_VERSION) {
      throw new UsageError('job document schemaVersion must be 1');
    }
    const extra = Object.keys(parsed).filter((k) => k !== 'schemaVersion' && k !== 'jobs');
    if (extra.length > 0) {
      throw new UsageError(`unknown job document field(s): ${extra.join(', ')}`);
    }
    if (!Array.isArray(parsed.jobs) || parsed.jobs.length === 0) {
      throw new UsageError('job document jobs must be a non-empty array');
    }
    for (const job of parsed.jobs) {
      validateJob(job);
    }
    return { jobs: parsed.jobs, multi: true };
  }
  validateJob(parsed);
  return { jobs: [parsed], multi: false };
}

/** The job echo recorded in a manifest: the accepted job, with storageState
 * redacted to a boolean so no path or contents leak through the manifest. */
export function jobEcho(job) {
  const echo = { ...job };
  if (echo.storageState !== undefined) {
    echo.storageState = true;
  }
  return echo;
}
