// Prepare vendor/: the self-contained tool bundle ShotKit ships with.
// - Playwright Chromium, installed into vendor/browsers through the
//   playwright-core version pinned in package.json.
// - adb copied from the Android SDK platform-tools, pinned to ADB_BUILD.
// Safe to re-run; it only installs what is missing or mismatched.
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor');
const BROWSERS = path.join(VENDOR, 'browsers');

// Pinned toolchain versions. Bump deliberately; the release archive and the
// clean-host check follow this file, not whatever the host happens to have.
export const PLAYWRIGHT_CORE_VERSION = JSON.parse(
  readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
).dependencies['playwright-core'];
export const ADB_BUILD = '37.0.1-15733141';

const SDK_DEFAULT = path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk');

function pathToFileHref(p) {
  return new URL(`file:///${p.replace(/\\/g, '/')}`).href;
}

function bundleChromium() {
  const cli = path.join(ROOT, 'node_modules', 'playwright-core', 'cli.js');
  if (!existsSync(cli)) {
    throw new Error('playwright-core is not installed; run npm install first');
  }
  mkdirSync(BROWSERS, { recursive: true });
  const res = spawnSync(process.execPath, [cli, 'install', 'chromium'], {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS },
  });
  if (res.status !== 0) {
    throw new Error(`playwright-core install chromium -> exit ${res.status}`);
  }
  const probe = spawnSync(
    process.execPath,
    ['--input-type=module', '--eval',
      `import { chromium } from ${JSON.stringify(pathToFileHref(path.join(ROOT, 'node_modules', 'playwright-core', 'index.mjs')))};
       process.stdout.write(chromium.executablePath());`],
    { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: BROWSERS }, encoding: 'utf8' },
  );
  if (probe.status !== 0 || !existsSync(probe.stdout.trim())) {
    throw new Error(`cannot resolve chromium path: ${probe.stderr || probe.stdout}`);
  }
  return probe.stdout.trim();
}

/** Pinned browser build from the installed playwright-core's registry. */
function chromiumBuild() {
  const file = path.join(ROOT, 'node_modules', 'playwright-core', 'browsers.json');
  const registry = JSON.parse(readFileSync(file, 'utf8'));
  const entry = registry.browsers.find((b) => b.name === 'chromium');
  if (!entry) throw new Error('browsers.json has no chromium entry');
  return { revision: `chromium-${entry.revision}`, version: entry.browserVersion };
}

/**
 * Copy the pinned adb (with its two Windows helper DLLs) from the Android SDK
 * into vendor/platform-tools. Refuses a mismatched build unless --force says
 * the bump is deliberate.
 */
function bundleAdb({ force }) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || SDK_DEFAULT;
  const src = path.join(sdk, 'platform-tools');
  if (!existsSync(path.join(src, 'adb.exe'))) {
    throw new Error(`adb not found under ${src}`);
  }
  const dst = path.join(VENDOR, 'platform-tools');
  const bundled = path.join(dst, 'adb.exe');
  const check = spawnSync(bundled, ['version'], { encoding: 'utf8' });
  if (check.status === 0 && check.stdout.includes(`Version ${ADB_BUILD}`)) {
    return { already: true };
  }
  const incoming = spawnSync(path.join(src, 'adb.exe'), ['version'], { encoding: 'utf8' });
  if (!incoming.stdout.includes(`Version ${ADB_BUILD}`) && !force) {
    throw new Error(`SDK adb is not the pinned build ${ADB_BUILD}; pass --force to bundle it deliberately`);
  }
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  for (const f of ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'NOTICE.txt', 'source.properties']) {
    if (existsSync(path.join(src, f))) cpSync(path.join(src, f), path.join(dst, f));
  }
  return { already: false };
}

function main() {
  const force = process.argv.includes('--force');
  mkdirSync(VENDOR, { recursive: true });
  const chromiumPath = bundleChromium();
  const build = chromiumBuild();
  const adb = bundleAdb({ force });
  const probe = spawnSync(path.join(VENDOR, 'platform-tools', 'adb.exe'), ['version'], { encoding: 'utf8' });
  const adbLines = String(probe.stdout ?? '').split(/\r?\n/);
  const versions = {
    'playwright-core': PLAYWRIGHT_CORE_VERSION,
    chromium: build.revision,
    chromiumVersion: build.version,
    chromiumExecutable: chromiumPath,
    adb: adbLines[0]?.replace('Android Debug Bridge version ', '') ?? 'unknown',
    adbBuild: ADB_BUILD,
  };
  writeFileSync(path.join(VENDOR, 'versions.json'), `${JSON.stringify(versions, null, 2)}\n`);
  console.log(`bundle ready: chromium ${build.version} (${build.revision}); adb ${versions.adb} ${adb.already ? 'already bundled' : 'bundled'}`);
}

main();
