// Bundle layout. Everything ShotKit ships with lives under vendor/ next to
// the repository root: browsers installed by playwright-core (vendor/browsers)
// and pinned platform-tools binaries (vendor/platform-tools). The release
// archive unpacks with this tree intact, which is what lets a clean host run
// captures with no global Playwright or adb.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
