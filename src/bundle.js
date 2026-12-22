// Bundle layout. Everything ShotKit ships with lives under vendor/ next to
// the repository root: browsers installed by playwright-core (vendor/browsers)
// and pinned platform-tools binaries (vendor/platform-tools). The release
// archive unpacks with this tree intact, which is what lets a clean host run
// captures with no global Playwright or adb.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CaptureError } from './errors.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VENDOR = path.join(ROOT, 'vendor');

// Recording defaults from the topic 3 research brief (measured 2026-12-22 on
// a 6s 1080p30 UI clip): MP4 + libx264, veryfast for live capture and medium
// for post-encode, CRF 23, yuv420p, 30 fps, -g 60. Hardware encoders (NVENC)
// stay an opt-in fallback only: on the same clip NVENC p5 cq 30 was 185.8 KB
// at PSNR 53.4 dB versus libx264 medium CRF 23 at 127.6 KB and 54.6 dB, about
// 46% more bytes for slightly lower measured quality. GIF is ~11x larger.
export const RECORDING_DEFAULT = Object.freeze({
  profile: 'default',
  container: 'mp4',
  videoCodec: 'libx264',
  preset: 'veryfast',
  crf: 23,
  pixFmt: 'yuv420p',
  fps: 30,
  gop: 60,
  threads: 4,
  movflags: '+faststart',
  bitexact: true,
  color: Object.freeze({
    matrix: 'bt709',
    primaries: 'bt709',
    transfer: 'bt709',
    range: 'tv',
  }),
});

export const RECORDING_PROFILES = Object.freeze({
  default: RECORDING_DEFAULT,
  post: Object.freeze({
    ...RECORDING_DEFAULT,
    profile: 'post',
    preset: 'medium',
  }),
});

export const HARDWARE_RECORDING_FALLBACK = Object.freeze({
  profile: 'hardware-fallback',
  videoCodec: 'h264_nvenc',
  args: Object.freeze(['-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-rc', 'vbr', '-cq', '30']),
  optIn: true,
  tradeoff: '46% more bytes at slightly lower measured quality (NVENC p5 cq 30: 185.8 KB, PSNR 53.4 dB vs libx264 medium CRF 23: 127.6 KB, 54.6 dB on a 6s 1080p30 UI clip)',
});

/** One recording profile's manifest descriptor. */
export function recordingProfile(name = 'default') {
  const profile = RECORDING_PROFILES[name];
  if (!profile) {
    throw new CaptureError('tool_failed', `unknown recording profile "${name}"`, 'windows');
  }
  return { ...profile, color: { ...profile.color } };
}

/**
 * ffmpeg arguments for a deterministic recording. `inputArgs` is the caller's
 * input arguments (for example ['-i', file] or a lavfi source). Bitexact
 * flags strip version-bearing tags; pinned threads keep hashes stable; the
 * bt709 x264 params tag color explicitly; +faststart puts moov first.
 */
export function recordingFfmpegArgs({ output, inputArgs = [], profile = 'default', threads } = {}) {
  const p = recordingProfile(profile);
  const threadCount = threads ?? p.threads;
  if (!Number.isInteger(threadCount) || threadCount < 1) {
    throw new CaptureError('tool_failed', 'recording threads must be a positive integer', 'windows');
  }
  if (typeof output !== 'string' || output === '') {
    throw new CaptureError('tool_failed', 'recording output path is required', 'windows');
  }
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-fflags', '+bitexact',
    '-flags:v', '+bitexact',
    ...inputArgs,
    '-map_metadata', '-1',
    '-map_chapters', '-1',
    '-write_tmcd', '0',
    '-an',
    '-c:v', p.videoCodec,
    '-preset', p.preset,
    '-crf', String(p.crf),
    '-pix_fmt', p.pixFmt,
    '-r', String(p.fps),
    '-g', String(p.gop),
    '-fps_mode', 'cfr',
    '-x264-params',
    `colorprim=${p.color.primaries}:transfer=${p.color.transfer}:colormatrix=${p.color.matrix}`,
    '-colorspace', p.color.matrix,
    '-color_range', p.color.range,
    '-movflags', p.movflags,
    '-threads', String(threadCount),
    output,
  ];
}

/** Pinned tool versions recorded by scripts/bundle.mjs, {} before bundling. */
export function toolVersions() {
  const file = path.join(VENDOR, 'versions.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

/** Absolute path inside vendor/, e.g. bundlePath('platform-tools', 'adb.exe'). */
export function bundlePath(...parts) {
  return path.join(VENDOR, ...parts);
}

/**
 * The bundled adb binary. tool_failed when absent: the bundle is a release
 * artifact, never a silent system download, and a host-global adb on PATH is
 * explicitly not what ShotKit runs.
 */
export function adbExecutable() {
  const exe = bundlePath('platform-tools', 'adb.exe');
  if (!existsSync(exe)) {
    throw new CaptureError(
      'tool_failed',
      'bundled adb is missing; run npm run bundle',
      'android',
    );
  }
  return exe;
}

/**
 * The bundled ffmpeg executable. Playwright ships it beside Chromium for video
 * muxing, so the Windows recorder encodes with the pinned bundle rather than a
 * host-global binary. Throws tool_failed when absent.
 */
export function ffmpegExecutable() {
  const browsers = bundlePath('browsers');
  if (existsSync(browsers)) {
    for (const entry of readdirSync(browsers)) {
      if (!entry.startsWith('ffmpeg-')) continue;
      for (const name of ['ffmpeg-win64.exe', 'ffmpeg-linux', 'ffmpeg-mac']) {
        const exe = path.join(browsers, entry, name);
        if (existsSync(exe)) return exe;
      }
    }
  }
  throw new CaptureError(
    'tool_failed',
    'bundled ffmpeg is missing; run npm run bundle',
    'windows',
  );
}

/**
 * The bundled Chromium executable. Prefers the exact path recorded by the
 * bundle script and falls back to the chromium-<rev>/chrome-win(64) layout so
 * a re-bundled vendor tree still resolves. Throws tool_failed when absent:
 * the bundle is a release artifact, never a silent system download.
 */
export function chromiumExecutable() {
  const recorded = toolVersions().chromiumExecutable;
  if (recorded && existsSync(recorded)) return recorded;
  const browsers = bundlePath('browsers');
  if (existsSync(browsers)) {
    for (const entry of readdirSync(browsers)) {
      if (!entry.startsWith('chromium-')) continue;
      for (const dir of ['chrome-win64', 'chrome-win']) {
        const exe = path.join(browsers, entry, dir, 'chrome.exe');
        if (existsSync(exe)) return exe;
      }
    }
  }
  throw new CaptureError(
    'tool_failed',
    'bundled Chromium is missing; run npm run bundle',
    'web',
  );
}
