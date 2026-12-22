// A small dependency-free zip reader/writer for the release archive.
// Only what ShotKit needs: store/deflate entries, a central directory listing,
// and single-entry readback. Fixed timestamps keep repeated builds byte-stable.
import { closeSync, openSync, readFileSync, readSync, statSync, writeSync } from 'node:fs';
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const FIXED_TIME = 0;
const FIXED_DATE = ((2026 - 1980) << 9) | (12 << 5) | 21;
const FLAGS_UTF8 = 0x0800;
const MAX32 = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function fail(message) {
  throw new Error(`zip: ${message}`);
}

function dosSize(value, label) {
  if (value > MAX32) fail(`${label} exceeds 4 GiB; zip64 is not supported`);
  return value;
}

/**
 * Write a zip from `[{name, data}]` or `[{name, file}]` entries in the given order.
 * Returns the entry list for callers that want to stamp it in a report.
 */
export function writeZip(zipPath, entries) {
  const fd = openSync(zipPath, 'w');
  const central = [];
  let offset = 0;
  try {
    for (const entry of entries) {
      const name = String(entry.name).replace(/\\/g, '/');
      if (name === '' || name.startsWith('/') || name.split('/').includes('..')) {
        fail(`unsafe entry name "${name}"`);
      }
      const raw = entry.data ?? readFileSync(entry.file);
      const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
      const crc = crc32(data);
      const deflated = deflateRawSync(data, { level: 1 });
      const useDeflate = deflated.length < data.length;
      const body = useDeflate ? deflated : data;
      const method = useDeflate ? 8 : 0;
      const nameBytes = Buffer.from(name, 'utf8');
      dosSize(data.length, `${name} size`);
      dosSize(body.length, `${name} compressed size`);
      if (offset > MAX32) fail('archive offset exceeds 4 GiB; zip64 is not supported');

      const local = Buffer.alloc(30);
      local.writeUInt32LE(SIG_LOCAL, 0);
      local.writeUInt16LE(20, 4);
      local.writeUInt16LE(FLAGS_UTF8, 6);
      local.writeUInt16LE(method, 8);
      local.writeUInt16LE(FIXED_TIME, 10);
      local.writeUInt16LE(FIXED_DATE, 12);
      local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(body.length, 18);
      local.writeUInt32LE(data.length, 22);
      local.writeUInt16LE(nameBytes.length, 26);
      local.writeUInt16LE(0, 28);
      writeSync(fd, local);
      writeSync(fd, nameBytes);
      writeSync(fd, body);

      const dir = Buffer.alloc(46);
      dir.writeUInt32LE(SIG_CENTRAL, 0);
      dir.writeUInt16LE(20, 4);
      dir.writeUInt16LE(20, 6);
      dir.writeUInt16LE(FLAGS_UTF8, 8);
      dir.writeUInt16LE(method, 10);
      dir.writeUInt16LE(FIXED_TIME, 12);
      dir.writeUInt16LE(FIXED_DATE, 14);
      dir.writeUInt32LE(crc, 16);
      dir.writeUInt32LE(body.length, 20);
      dir.writeUInt32LE(data.length, 24);
      dir.writeUInt16LE(nameBytes.length, 28);
      dir.writeUInt16LE(0, 30);
      dir.writeUInt16LE(0, 32);
      dir.writeUInt16LE(0, 34);
      dir.writeUInt16LE(0, 36);
      dir.writeUInt32LE(0, 38);
      dir.writeUInt32LE(offset, 42);
      central.push(Buffer.concat([dir, nameBytes]));
      offset += local.length + nameBytes.length + body.length;
    }
    if (central.length > 0xffff) fail('too many entries for zip without zip64');
    const centralStart = offset;
    for (const record of central) {
      writeSync(fd, record);
      offset += record.length;
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(SIG_EOCD, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(central.length, 8);
    eocd.writeUInt16LE(central.length, 10);
    eocd.writeUInt32LE(offset - centralStart, 12);
    eocd.writeUInt32LE(centralStart, 16);
    eocd.writeUInt16LE(0, 20);
    writeSync(fd, eocd);
  } finally {
    closeSync(fd);
  }
  return entries.map((entry) => String(entry.name).replace(/\\/g, '/'));
}

function readAt(fd, position, length) {
  const buffer = Buffer.alloc(length);
  let done = 0;
  while (done < length) {
    const read = readSync(fd, buffer, done, length - done, position + done);
    if (read <= 0) break;
    done += read;
  }
  return done === length ? buffer : buffer.subarray(0, done);
}

/** The central directory as `[{name, method, crc, compressedSize, size, offset}]`. */
export function readZipEntries(zipPath) {
  const fd = openSync(zipPath, 'r');
  try {
    const length = statSync(zipPath).size;
    const tailLength = Math.min(length, 0xffff + 22);
    const tailStart = length - tailLength;
    const tail = readAt(fd, tailStart, tailLength);
    let eocd = -1;
    for (let at = tail.length - 22; at >= 0; at -= 1) {
      if (tail.readUInt32LE(at) === SIG_EOCD) {
        eocd = at;
        break;
      }
    }
    if (eocd < 0) fail(`${zipPath} has no end-of-central-directory record`);
    const total = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdStart = tail.readUInt32LE(eocd + 16);
    const directory = readAt(fd, cdStart, cdSize);
    const entries = [];
    let at = 0;
    for (let index = 0; index < total; index += 1) {
      if (directory.readUInt32LE(at) !== SIG_CENTRAL) fail(`central directory entry ${index} is corrupt`);
      const flags = directory.readUInt16LE(at + 8);
      const method = directory.readUInt16LE(at + 10);
      const crc = directory.readUInt32LE(at + 16);
      const compressedSize = directory.readUInt32LE(at + 20);
      const size = directory.readUInt32LE(at + 24);
      const nameLength = directory.readUInt16LE(at + 28);
      const extraLength = directory.readUInt16LE(at + 30);
      const commentLength = directory.readUInt16LE(at + 32);
      const offset = directory.readUInt32LE(at + 42);
      const name = directory.subarray(at + 46, at + 46 + nameLength).toString(flags & FLAGS_UTF8 ? 'utf8' : 'latin1');
      entries.push({ name, method, flags, crc, compressedSize, size, offset });
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } finally {
    closeSync(fd);
  }
}

/** Read and verify one entry's bytes from a zip. */
export function readZipEntry(zipPath, name) {
  const header = readZipEntries(zipPath).find((entry) => entry.name === name);
  if (header === undefined) fail(`no entry ${name} in ${zipPath}`);
  const fd = openSync(zipPath, 'r');
  try {
    const local = readAt(fd, header.offset, 30);
    if (local.readUInt32LE(0) !== SIG_LOCAL) fail(`local header for ${name} is corrupt`);
    const nameLength = local.readUInt16LE(26);
    const extraLength = local.readUInt16LE(28);
    const body = readAt(fd, header.offset + 30 + nameLength + extraLength, header.compressedSize);
    const data = header.method === 8 ? inflateRawSync(body) : header.method === 0 ? Buffer.from(body) : fail(`entry ${name} uses method ${header.method}`);
    if (data.length !== header.size) fail(`entry ${name} size mismatch`);
    if (crc32(data) !== header.crc) fail(`entry ${name} crc mismatch`);
    return data;
  } finally {
    closeSync(fd);
  }
}

/** All regular files under `dir` as slash paths relative to `dir`, sorted. */
export function listFiles(dir, { skip = () => false } = {}) {
  const out = [];
  const walk = (current) => {
    for (const entry of readdirSorted(current)) {
      const full = `${current}/${entry}`;
      if (skip(full)) continue;
      const info = statSync(full);
      if (info.isDirectory()) walk(full);
      else if (info.isFile()) out.push(full);
    }
  };
  walk(dir.replace(/\\/g, '/'));
  return out;
}

import { readdirSync } from 'node:fs';
function readdirSorted(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => !entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}
