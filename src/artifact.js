// Artifact collection: the shared rule that every file a capture leaves in the
// output directory is hashed, probed, and described exactly as the manifest
// schema requires. Backends hand over written files; this turns them into
// artifact records.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { mp4Meta, pngSize, webmMeta } from './probe/media.js';

const MIME = {
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

/**
 * Describe a file inside the output directory as a manifest artifact.
 * @param {string} outDir absolute output directory
 * @param {string} relPath file path relative to outDir
 * @param {{target: string, jobId?: string, tool: string, toolVersion: string}} meta
 */
export function describeArtifact(outDir, relPath, meta) {
  const abs = path.join(outDir, relPath);
  const buf = readFileSync(abs);
  const ext = path.extname(relPath).toLowerCase();
  const mime = MIME[ext];
  if (!mime) {
    throw new Error(`unknown artifact extension "${ext}"`);
  }
  const artifact = {
    path: relPath.split(path.sep).join('/'),
    kind: mime === 'image/png' ? 'image' : 'video',
    mime,
    bytes: statSync(abs).size,
    sha256: createHash('sha256').update(buf).digest('hex'),
    target: meta.target,
    createdAt: new Date().toISOString(),
    tool: meta.tool,
    toolVersion: meta.toolVersion,
  };
  if (meta.jobId !== undefined) artifact.jobId = meta.jobId;

  if (mime === 'image/png') {
    const size = pngSize(buf);
    if (!size) throw new Error(`${relPath} is not a readable PNG`);
    artifact.width = size.width;
    artifact.height = size.height;
  } else if (mime === 'video/webm') {
    const probe = webmMeta(buf);
    if (!probe.playable) throw new Error(`${relPath} is not a readable WebM`);
    if (probe.durationMs !== undefined) artifact.durationMs = probe.durationMs;
    if (probe.width !== undefined) artifact.width = probe.width;
    if (probe.height !== undefined) artifact.height = probe.height;
  } else if (mime === 'video/mp4') {
    const probe = mp4Meta(buf);
    if (!probe.playable) throw new Error(`${relPath} is not a readable MP4`);
    if (probe.durationMs !== undefined) artifact.durationMs = probe.durationMs;
    if (probe.width !== undefined) artifact.width = probe.width;
    if (probe.height !== undefined) artifact.height = probe.height;
  }
  return artifact;
}

/** File base name for a job: its id, sanitized, or target-mode. */
export function jobBaseName(job) {
  const raw = job.id ?? `${job.target}-${job.mode}`;
  return raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '') || 'shot';
}
