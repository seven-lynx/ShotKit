// Small, dependency-free media probes used to fill manifest artifact fields:
// PNG dimensions from IHDR, MP4 duration/size from moov, WebM duration and
// frame size from the EBML header. Enough to answer "is this playable, how
// big, how long" without shipping a media stack.

/** PNG: bytes 16..24 of IHDR hold width/height. */
export function pngSize(buf) {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i += 1) if (buf[i] !== sig[i]) return null;
  if (buf.readUInt32BE(12) !== 0x49484452) return null; // IHDR
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function findMp4Box(buf, start, end, type) {
  let pos = start;
  while (pos + 8 <= end) {
    let size = buf.readUInt32BE(pos);
    const boxType = buf.toString('latin1', pos + 4, pos + 8);
    let header = 8;
    if (size === 1) {
      size = Number(buf.readBigUInt64BE(pos + 8));
      header = 16;
    } else if (size === 0) {
      size = end - pos;
    }
    if (size < header || pos + size > end) return null;
    if (boxType === type) return { start: pos + header, end: pos + size };
    pos += size;
  }
  return null;
}

/** MP4: mvhd carries timescale/duration; a zero there falls back to the
 * first trak's mdhd (Samsung screenrecord writes both). tkhd last 8 bytes
 * carry width/height as 16.16 fixed point. */
export function mp4Meta(buf) {
  const moov = findMp4Box(buf, 0, buf.length, 'moov');
  if (!moov) return { playable: false };
  const mvhd = findMp4Box(buf, moov.start, moov.end, 'mvhd');
  if (!mvhd) return { playable: false };
  const meta = { playable: true };
  const times = readMvhdTimes(buf, mvhd);
  if (times && times.duration > 0) {
    meta.durationMs = Math.round((times.duration / times.timescale) * 1000);
  }
  const trak = findMp4Box(buf, moov.start, moov.end, 'trak');
  if (trak) {
    if (!meta.durationMs) {
      // Sparse-encoding fallback (Samsung screenrecord): the media header of
      // the first track carries the real sample duration.
      const mdia = findMp4Box(buf, trak.start, trak.end, 'mdia');
      const mdhd = mdia && findMp4Box(buf, mdia.start, mdia.end, 'mdhd');
      if (mdhd) {
        const t = readMdhdTimes(buf, mdhd);
        if (t && t.duration > 0) meta.durationMs = Math.round((t.duration / t.timescale) * 1000);
      }
    }
    const tkhd = findMp4Box(buf, trak.start, trak.end, 'tkhd');
    if (tkhd) {
      meta.width = buf.readUInt16BE(tkhd.end - 8);
      meta.height = buf.readUInt16BE(tkhd.end - 4);
    }
  }
  return meta;
}

function readMvhdTimes(buf, mvhd) {
  const version = buf[mvhd.start];
  if (version === 1) {
    return {
      timescale: buf.readUInt32BE(mvhd.start + 20),
      duration: Number(buf.readBigUInt64BE(mvhd.start + 24)),
    };
  }
  return {
    timescale: buf.readUInt32BE(mvhd.start + 12),
    duration: buf.readUInt32BE(mvhd.start + 16),
  };
}

function readMdhdTimes(buf, mdhd) {
  const version = buf[mdhd.start];
  if (version === 1) {
    return {
      timescale: buf.readUInt32BE(mdhd.start + 20),
      duration: Number(buf.readBigUInt64BE(mdhd.start + 24)),
    };
  }
  return {
    timescale: buf.readUInt32BE(mdhd.start + 12),
    duration: buf.readUInt32BE(mdhd.start + 16),
  };
}

// --- EBML (WebM) ---------------------------------------------------------

const EBML_MASTERS = new Set([
  0x1a45dfa3, // EBML header
  0x18538067, // Segment
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0xae, // TrackEntry
  0xe0, // Video
]);
const ID_DURATION = 0x4489;
const ID_TIMECODESCALE = 0x2ad7b718;
// Matroska/WebM canonical IDs: PixelWidth and PixelHeight are 1-byte elements.
const ID_PIXELWIDTH = 0xb0;
const ID_PIXELHEIGHT = 0xba;

function readId(buf, pos) {
  const first = buf[pos];
  if (first === undefined) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || pos + len > buf.length) return null;
  let id = first;
  for (let i = 1; i < len; i += 1) id = id * 256 + buf[pos + i];
  return { id, size: len };
}

function readVintSize(buf, pos) {
  const first = buf[pos];
  if (first === undefined) return null;
  let len = 1;
  let mask = 0x80;
  while (len <= 8 && !(first & mask)) {
    mask >>= 1;
    len += 1;
  }
  if (len > 8 || pos + len > buf.length) return null;
  let size = first & (mask - 1);
  for (let i = 1; i < len; i += 1) size = size * 256 + buf[pos + i];
  return { size, length: len };
}

/** Walk EBML elements under `start..end`, depth-limited, collecting IDs. */
function walk(buf, start, end, ids, out, depth = 0) {
  if (depth > 4) return;
  let pos = start;
  while (pos < end) {
    const id = readId(buf, pos);
    if (!id) return;
    pos += id.size;
    const sz = readVintSize(buf, pos);
    if (!sz) return;
    pos += sz.length;
    const childStart = pos;
    const childEnd = Math.min(pos + sz.size, end);
    if (ids.includes(id.id)) {
      if (!out.has(id.id)) out.set(id.id, buf.subarray(childStart, childEnd));
    }
    if (EBML_MASTERS.has(id.id)) {
      walk(buf, childStart, childEnd, ids, out, depth + 1);
    }
    pos = childEnd;
  }
}

/** WebM: duration from Info/Duration (scaled by TimecodeScale) and the first
 * video track's pixel size. */
export function webmMeta(buf) {
  const magic = 0x1a45dfa3;
  const first = buf.length >= 4 ? buf.readUInt32BE(0) : 0;
  if (first !== magic) return { playable: false };
  const found = new Map();
  const ids = [ID_DURATION, ID_TIMECODESCALE, ID_PIXELWIDTH, ID_PIXELHEIGHT];
  walk(buf, 0, buf.length, ids, found);
  const meta = { playable: found.has(ID_PIXELWIDTH) && found.has(ID_PIXELHEIGHT) };
  if (found.has(ID_DURATION)) {
    const d = found.get(ID_DURATION);
    const duration = d.length === 4 ? d.readFloatBE(0) : d.readDoubleBE(0);
    let scale = 1000000; // default TimecodeScale: ns per unit -> ms divisor 1e6
    if (found.has(ID_TIMECODESCALE)) {
      const t = found.get(ID_TIMECODESCALE);
      scale = 0;
      for (let i = 0; i < t.length; i += 1) scale = scale * 256 + t[i];
    }
    meta.durationMs = Math.round((duration * scale) / 1e6);
  }
  if (found.has(ID_PIXELWIDTH)) meta.width = uint(found.get(ID_PIXELWIDTH));
  if (found.has(ID_PIXELHEIGHT)) meta.height = uint(found.get(ID_PIXELHEIGHT));
  return meta;
}

function uint(buf) {
  let v = 0;
  for (let i = 0; i < buf.length; i += 1) v = v * 256 + buf[i];
  return v;
}
