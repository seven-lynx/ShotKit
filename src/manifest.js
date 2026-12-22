// Manifest construction. The shapes here are the frozen contract in
// schema/manifest.schema.json: success carries artifacts, failure carries the
// documented error object and claims none.
import { jobEcho } from './jobdoc.js';

export const SCHEMA_VERSION = 1;

export function successManifest({ jobs, multi, artifacts, warnings = [], tools = {} }) {
  const encoders = {};
  for (const artifact of artifacts) {
    if (artifact.encoding) encoders[artifact.mime] = artifact.encoding;
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    ...(multi ? { jobs: jobs.map(jobEcho) } : { job: jobEcho(jobs[0]) }),
    ok: true,
    artifacts,
    warnings,
    error: null,
    tools: { ...tools, ...(Object.keys(encoders).length > 0 ? { encoders } : {}) },
  };
}

/**
 * Failure manifest per the plan: `{"ok":false,"error":{"code","message",
 * "target"}}` and no claimed artifacts.
 */
export function failureManifest({ jobs, multi, code, message, target, warnings = [], tools = {} }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    ...(multi ? { jobs: jobs.map(jobEcho) } : { job: jobs?.length ? jobEcho(jobs[0]) : undefined }),
    ok: false,
    artifacts: [],
    warnings,
    error: { code, message, target },
    tools,
  };
}

export function usageFailure(message) {
  return {
    schemaVersion: SCHEMA_VERSION,
    ok: false,
    artifacts: [],
    warnings: [],
    error: { code: 'usage', message },
    tools: {},
  };
}
