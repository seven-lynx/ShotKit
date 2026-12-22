// Artifact collection: the shared rule that every file a capture leaves in the
// output directory is hashed, probed, and described exactly as the manifest
// schema requires. Backends hand over written files; this turns them into
// artifact records.
//
// Image bytes are a contract, not whatever the capture encoder happened to
// emit: PNG is re-encoded deterministically (fixed filters, zlib level,
// metadata allowlist, interlace 0) so two runs over the same pixels produce
// equal bytes, and the encoder version/options are recorded in the manifest.
// WebP has no canonical bytes either: the default profile is lossless with
// `-lossless -z 6 -exact -metadata none` on libwebp >= 1.6.0, lossy is opt-in
// with explicit parameters, and DPI lives in the manifest because WebP has no
// standard density chunk.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { constants as zlibConstants, deflateSync, inflateSync } from 'node:zlib';

import { mp4Meta, pngSize, webmMeta } from './probe/media.js';

const MIME = {
  '.png': 'image/png',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
};

export const PNG_OPTIONS = Object.freeze({
  zlibLevel: 6,
  memLevel: 8,
  windowBits: 15,
  strategy: 'default',
  filter: 'none',
  interlace: 0,
  idatChunkBytes: 8192,
  metadata: 'allowlist',
  colorDeclaration: 'sRGB',
});

export const WEBP_LOSSLESS_OPTIONS = Object.freeze({
  lossless: true,
  preset: 'z6',
  exact: true,
  metadata: 'none',
  threads: 1,
});

export const WEBP_LOSSY_DEFAULTS = Object.freeze({
  lossless: false,
  preset: 'text',
  method: 6,
  metadata: 'none',
  threads: 1,
});

/** The encoder version/options record stored in a manifest artifact. */
export function imageEncoding(format, options = {}) {
  const dpi = options.dpi ?? null;
  if (format === 'png') {
    return {
      format: 'png',
      mode: 'lossless',
      encoder: { name: 'node-zlib', version: process.versions.zlib ?? 'unknown' },
      options: { ...PNG_OPTIONS, dpi },
      metadataPolicy: 'allowlist',
    };
  }
  if (format === 'webp') {
    const lossless = options.lossless !== false;
    const opts = lossless
      ? { ...WEBP_LOSSLESS_OPTIONS, dpi }
      : {
          ...WEBP_LOSSY_DEFAULTS,
          preset: options.preset ?? WEBP_LOSSY_DEFAULTS.preset,
          quality: options.quality,
          dpi,
        };
    if (!lossless && (!Number.isInteger(options.quality) || options.quality < 0 || options.quality > 100)) {
      throw new Error('WebP lossy encoding is opt-in and needs an explicit quality 0-100');
    }
    return {
      format: 'webp',
      mode: lossless ? 'lossless' : 'lossy',
      encoder: { name: 'libwebp', version: '>=1.6.0' },
      options: opts,
      metadataPolicy: 'none',
    };
  }
  throw new Error(`unknown image format "${format}"`);
}

/**
 * cwebp argument contract. Lossless is the default and needs `-exact` to keep
 * RGB under fully transparent pixels; lossy is opt-in with an explicit quality
 * and `-preset text` first. Metadata is always `none`; DPI is manifest-only.
 */
export function webpEncodeArgs(options = {}) {
  if (options.lossless !== false) {
    if (options.exact === false) {
      throw new Error('WebP lossless RGBA requires -exact so transparent pixels keep their RGB');
    }
    return ['-lossless', '-z', '6', '-exact', '-metadata', 'none'];
  }
  if (!Number.isInteger(options.quality) || options.quality < 0 || options.quality > 100) {
    throw new Error('WebP lossy encoding is opt-in and needs an explicit quality 0-100');
  }
  const preset = options.preset ?? WEBP_LOSSY_DEFAULTS.preset;
  return ['-preset', preset, '-q', String(options.quality), '-m', String(WEBP_LOSSY_DEFAULTS.method), '-metadata', 'none'];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function isPngSig(buf) {
  return !!buf && buf.length >= 8 && buf.subarray(0, 8).toString('hex') === '89504e470d0a1a0a';
}

function pngChunks(buf) {
  const chunks = [];
  let off = 8;
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    if (off + 12 + len > buf.length) break;
    const type = buf.toString('latin1', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    chunks.push({ type, data });
    off += 12 + len;
    if (type === 'IEND') break;
  }
  return chunks;
}

/**
 * Decode an 8-bit RGB/RGBA non-interlaced PNG to raw unfiltered pixels.
 * Returns null for anything else so callers can fall back to metadata
 * stripping without corrupting pixels.
 */
export function decodePng8(buf) {
  if (!isPngSig(buf)) return null;
  try {
    const chunks = pngChunks(buf);
    const ihdr = chunks.find((c) => c.type === 'IHDR');
    if (!ihdr || ihdr.data.length < 13) return null;
    const width = ihdr.data.readUInt32BE(0);
    const height = ihdr.data.readUInt32BE(4);
    const bitDepth = ihdr.data[8];
    const colorType = ihdr.data[9];
    const interlace = ihdr.data[12];
    const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : null;
    if (!channels || width === 0 || height === 0 || bitDepth !== 8 || interlace !== 0) return null;
    const idat = Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data));
    const raw = inflateSync(idat);
    const stride = width * channels;
    if (raw.length < height * (stride + 1)) return null;
    const pixels = Buffer.alloc(height * stride);
    let prev = Buffer.alloc(stride);
    let p = 0;
    for (let y = 0; y < height; y += 1) {
      const filter = raw[p];
      p += 1;
      const row = Buffer.from(raw.subarray(p, p + stride));
      p += stride;
      for (let x = 0; x < stride; x += 1) {
        const a = x >= channels ? row[x - channels] : 0;
        const b = prev[x];
        const c = x >= channels ? prev[x - channels] : 0;
        let v = row[x];
        if (filter === 1) v = (v + a) & 0xff;
        else if (filter === 2) v = (v + b) & 0xff;
        else if (filter === 3) v = (v + ((a + b) >> 1)) & 0xff;
        else if (filter === 4) {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
        } else if (filter !== 0) {
          return null;
        }
        row[x] = v;
      }
      row.copy(pixels, y * stride);
      prev = row;
    }
    return { width, height, channels, pixels };
  } catch {
    return null;
  }
}

/** Deterministic PNG bytes: filter 0, zlib level 6, fixed chunks, no wall clock. */
export function encodeDeterministicPng({ width, height, channels, pixels, dpi, srgb = true }) {
  if (!(width > 0) || !(height > 0) || (channels !== 3 && channels !== 4)) {
    throw new Error('deterministic PNG needs positive dimensions and 3 or 4 channels');
  }
  const stride = width * channels;
  if (!pixels || pixels.length !== stride * height) {
    throw new Error('deterministic PNG pixel buffer does not match width/height/channels');
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = channels === 4 ? 6 : 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr)];
  if (srgb) parts.push(pngChunk('sRGB', Buffer.from([1])));
  if (Number.isFinite(dpi) && dpi > 0) {
    const ppm = Math.round(dpi / 0.0254);
    const phys = Buffer.alloc(9);
    phys.writeUInt32BE(ppm, 0);
    phys.writeUInt32BE(ppm, 4);
    phys[8] = 1;
    parts.push(pngChunk('pHYs', phys));
  }
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = deflateSync(raw, {
    level: PNG_OPTIONS.zlibLevel,
    memLevel: PNG_OPTIONS.memLevel,
    windowBits: PNG_OPTIONS.windowBits,
    strategy: zlibConstants.Z_DEFAULT_STRATEGY,
  });
  for (let off = 0; off < idat.length; off += PNG_OPTIONS.idatChunkBytes) {
    parts.push(pngChunk('IDAT', idat.subarray(off, off + PNG_OPTIONS.idatChunkBytes)));
  }
  parts.push(pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/**
 * Metadata allowlist for PNGs whose pixels cannot be decoded here: keep only
 * required image chunks plus one color declaration; strip tIME/eXIf/text and
 * all other ancillary chunks. pHYs is dropped unless an explicit DPI is asked.
 */
export function sanitizePng(buf, { dpi } = {}) {
  if (!isPngSig(buf)) throw new Error('not a PNG: missing signature');
  const keep = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB']);
  const out = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])];
  let sawSrgb = false;
  for (const chunk of pngChunks(buf)) {
    if (chunk.type === 'pHYs') continue;
    if (!keep.has(chunk.type)) continue;
    if (chunk.type === 'sRGB') {
      if (sawSrgb) continue;
      sawSrgb = true;
    }
    out.push(pngChunk(chunk.type, chunk.data));
  }
  if (Number.isFinite(dpi) && dpi > 0) {
    // One canonical pHYs immediately after IHDR, replacing any source chunk.
    const phys = Buffer.alloc(9);
    const ppm = Math.round(dpi / 0.0254);
    phys.writeUInt32BE(ppm, 0);
    phys.writeUInt32BE(ppm, 4);
    phys[8] = 1;
    out.splice(2, 0, pngChunk('pHYs', phys));
  }
  return Buffer.concat(out);
}

/** Canonical PNG bytes: decode and deterministically re-encode, else strip metadata. */
export function canonicalizePng(buf, { dpi } = {}) {
  const decoded = decodePng8(buf);
  if (decoded) return encodeDeterministicPng({ ...decoded, dpi });
  return sanitizePng(buf, { dpi });
}

/**
 * Describe a file inside the output directory as a manifest artifact.
 * @param {string} outDir absolute output directory
 * @param {string} relPath file path relative to outDir
 * @param {{target: string, jobId?: string, tool: string, toolVersion: string, dpi?: number}} meta
 */
export function describeArtifact(outDir, relPath, meta) {
  const abs = path.join(outDir, relPath);
  let buf = readFileSync(abs);
  const ext = path.extname(relPath).toLowerCase();
  const mime = MIME[ext];
  if (!mime) {
    throw new Error(`unknown artifact extension "${ext}"`);
  }
  if (mime === 'image/png') {
    const canonical = canonicalizePng(buf, { dpi: meta.dpi });
    if (!canonical.equals(buf)) {
      writeFileSync(abs, canonical);
      buf = canonical;
    }
  }
  const artifact = {
    path: relPath.split(path.sep).join('/'),
    kind: mime === 'image/png' ? 'image' : 'video',
    mime,
    bytes: buf.length,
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
    artifact.encoding = imageEncoding('png', { dpi: meta.dpi });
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
