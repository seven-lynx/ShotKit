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
