// Research-enhancements step 04: deterministic PNG/WebP bytes by contract.
// PNG is re-encoded with pinned options and a metadata allowlist so equal
// pixels give equal bytes; the manifest records encoder versions and options;
// WebP lossless is the default with -exact and lossy is opt-in.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {
  PNG_OPTIONS,
  canonicalizePng,
  decodePng8,
  describeArtifact,
  encodeDeterministicPng,
  imageEncoding,
  sanitizePng,
  webpEncodeArgs,
} from '../src/artifact.js';
import { successManifest } from '../src/manifest.js';
import { pngSize } from '../src/probe/media.js';
import { scratchDir } from './helpers/scratch.js';

const PIXELS = Buffer.from([
  255, 0, 0, 255,
  0, 255, 0, 128,
  0, 0, 255, 0,
  10, 20, 30, 255,
]);

function rawChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
}

function injectChunks(png, chunks) {
  // IHDR ends at byte 33 (8 signature + 25 IHDR chunk); inject metadata after it.
  return Buffer.concat([png.subarray(0, 33), ...chunks, png.subarray(33)]);
}

function typesOf(png) {
  const types = [];
  let off = 8;
  while (off + 12 <= png.length) {
    const len = png.readUInt32BE(off);
    const type = png.toString('latin1', off + 4, off + 8);
    types.push(type);
    off += 12 + len;
    if (type === 'IEND') break;
  }
  return types;
}

test('two canonical PNG runs on one input give equal bytes and strip metadata', () => {
  const base = encodeDeterministicPng({ width: 2, height: 2, channels: 4, pixels: PIXELS });
  const dirty = injectChunks(base, [
    rawChunk('tIME', Buffer.from([0x07, 0xea, 12, 22, 10, 0, 0])),
    rawChunk('tEXt', Buffer.from('Comment\0wall clock', 'latin1')),
    rawChunk('eXIf', Buffer.from('MM\0*', 'latin1')),
    rawChunk('pHYs', Buffer.from([0, 0, 0x0e, 0xc4, 0, 0, 0x0e, 0xc4, 1])),
  ]);
  const first = canonicalizePng(dirty);
  const second = canonicalizePng(dirty);
  assert.deepEqual(first, second, 'two runs over one input are byte-equal');
  assert.deepEqual(first, base, 'metadata, wall clock, and unasked pHYs are gone');
  const text = first.toString('latin1');
  assert.equal(text.includes('tIME'), false);
  assert.equal(text.includes('tEXt'), false);
  assert.equal(text.includes('eXIf'), false);
  assert.equal(text.includes('pHYs'), false);
  assert.ok(typesOf(first).includes('sRGB'), 'one fixed sRGB color declaration');
  const decoded = decodePng8(first);
  assert.equal(decoded.width, 2);
  assert.equal(decoded.height, 2);
  assert.equal(decoded.channels, 4);
  assert.deepEqual(decoded.pixels, PIXELS, 'pixel values survive the canonical encode');
});

test('explicit DPI writes one canonical pHYs: 96 dpi is 3780 px/m on both axes', () => {
  const png = encodeDeterministicPng({ width: 1, height: 1, channels: 3, pixels: Buffer.from([1, 2, 3]), dpi: 96 });
  assert.equal(typesOf(png).filter((t) => t === 'pHYs').length, 1);
  const at = png.indexOf(Buffer.from('pHYs', 'latin1'));
  const data = png.subarray(at + 4, at + 13);
  assert.equal(data.readUInt32BE(0), 3780);
  assert.equal(data.readUInt32BE(4), 3780);
  assert.equal(data[8], 1, 'unit is metres');
  assert.equal(imageEncoding('png', { dpi: 96 }).options.dpi, 96);
  assert.equal(imageEncoding('png').options.dpi, null);
});

test('describeArtifact rewrites the PNG to canonical bytes and records encoder options', (t) => {
  const dir = scratchDir('shotkit-meta-');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const base = encodeDeterministicPng({ width: 2, height: 2, channels: 4, pixels: PIXELS });
  const dirty = injectChunks(base, [
    rawChunk('tIME', Buffer.from([0x07, 0xea, 12, 22, 10, 0, 0])),
    rawChunk('tEXt', Buffer.from('Software\0source encoder', 'latin1')),
  ]);
  writeFileSync(path.join(dir, 'shot.png'), dirty);
  const art = describeArtifact(dir, 'shot.png', {
    target: 'windows',
    jobId: 'shot',
    tool: 'win32-gdi',
    toolVersion: '1',
  });
  const onDisk = readFileSync(path.join(dir, 'shot.png'));
  assert.deepEqual(onDisk, base, 'the artifact on disk is canonical');
  assert.equal(art.bytes, onDisk.length);
  assert.equal(art.sha256, createHash('sha256').update(onDisk).digest('hex'));
  assert.equal(art.width, 2);
  assert.equal(art.height, 2);
  assert.equal(pngSize(onDisk).width, 2);
  assert.equal(art.encoding.format, 'png');
  assert.equal(art.encoding.mode, 'lossless');
  assert.equal(art.encoding.encoder.name, 'node-zlib');
  assert.equal(art.encoding.encoder.version, process.versions.zlib);
  assert.equal(art.encoding.options.zlibLevel, PNG_OPTIONS.zlibLevel);
  assert.equal(art.encoding.options.filter, 'none');
  assert.equal(art.encoding.options.interlace, 0);
  assert.equal(art.encoding.metadataPolicy, 'allowlist');
  const manifest = successManifest({
    jobs: [{ id: 'shot', target: 'windows', mode: 'screenshot' }],
    multi: false,
    artifacts: [art],
    tools: { windowsBuild: '10.0.26300.1' },
  });
  assert.deepEqual(manifest.tools.encoders['image/png'], art.encoding, 'manifest tools mirror the encoder options');
  assert.equal(manifest.tools.windowsBuild, '10.0.26300.1');
});

test('sanitizePng is the allowlist fallback for PNGs this build cannot decode', () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 3; // indexed color: not decoded here, so metadata stripping is the fallback
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const fake = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    rawChunk('IHDR', ihdr),
    rawChunk('PLTE', Buffer.from([0, 0, 0])),
    rawChunk('tEXt', Buffer.from('Comment\0x', 'latin1')),
    rawChunk('tIME', Buffer.from([1, 2, 3, 4, 5, 6, 7])),
    rawChunk('eXIf', Buffer.from('MM', 'latin1')),
    rawChunk('pHYs', Buffer.from([0, 0, 0x0e, 0xc4, 0, 0, 0x0e, 0xc4, 1])),
    rawChunk('IDAT', Buffer.from([0])),
    rawChunk('IEND', Buffer.alloc(0)),
  ]);
  assert.equal(decodePng8(fake), null);
  const clean = sanitizePng(fake);
  assert.deepEqual(typesOf(clean), ['IHDR', 'PLTE', 'IDAT', 'IEND']);
  const withDpi = sanitizePng(fake, { dpi: 96 });
  assert.deepEqual(typesOf(withDpi), ['IHDR', 'pHYs', 'PLTE', 'IDAT', 'IEND']);
});

test('WebP defaults to lossless with -exact and lossy is opt-in with explicit quality', () => {
  assert.deepEqual(webpEncodeArgs(), ['-lossless', '-z', '6', '-exact', '-metadata', 'none']);
  assert.equal(webpEncodeArgs().includes('-q'), false, 'preset -z is not mixed with -q/-m');
  assert.equal(webpEncodeArgs().includes('-near_lossless'), false);
  assert.equal(webpEncodeArgs().includes('-mt'), false, 'single-threaded by default');
  assert.throws(() => webpEncodeArgs({ exact: false }), /-exact/);
  assert.throws(() => webpEncodeArgs({ lossless: false }), /opt-in.*quality/);
  assert.throws(() => webpEncodeArgs({ lossless: false, quality: 101 }), /quality/);
  const lossy = webpEncodeArgs({ lossless: false, quality: 80 });
  assert.deepEqual(lossy, ['-preset', 'text', '-q', '80', '-m', '6', '-metadata', 'none']);
  assert.equal(lossy.includes('-exact'), false);
  assert.equal(lossy.includes('-metadata') && lossy[lossy.indexOf('-metadata') + 1], 'none');

  const profile = imageEncoding('webp', { dpi: 144 });
  assert.equal(profile.mode, 'lossless');
  assert.equal(profile.encoder.name, 'libwebp');
  assert.match(profile.encoder.version, />=1\.6\.0/);
  assert.equal(profile.options.exact, true);
  assert.equal(profile.options.metadata, 'none');
  assert.equal(profile.options.dpi, 144, 'DPI lives in the manifest, not a WebP chunk');
  assert.equal(profile.metadataPolicy, 'none');
  const lossyProfile = imageEncoding('webp', { lossless: false, quality: 80 });
  assert.equal(lossyProfile.mode, 'lossy');
  assert.equal(lossyProfile.options.quality, 80);
  assert.equal(lossyProfile.options.preset, 'text');
  assert.match(lossyProfile.encoder.version, />=1\.6\.0/);
  assert.throws(() => imageEncoding('webp', { lossless: false }), /explicit quality/);
});
