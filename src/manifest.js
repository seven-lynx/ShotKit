// Manifest construction. The shapes here are the frozen contract in
// schema/manifest.schema.json: success carries artifacts, failure carries the
// documented error object and claims none.
import { jobEcho } from './jobdoc.js';

export const SCHEMA_VERSION = 1;

export function successManifest({ job, artifacts, warnings = [], tools = {} }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    job: jobEcho(job),
    ok: true,
    artifacts,
    warnings,
    error: null,
    tools,
  };
}

/**
 * Failure manifest per the plan: `{"ok":false,"error":{"code","message",
 * "target"}}` and no claimed artifacts.
 */
export function failureManifest({ job, code, message, target, warnings = [], tools = {} }) {
  return {
    schemaVersion: SCHEMA_VERSION,
    job: job ? jobEcho(job) : undefined,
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
