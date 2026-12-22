// Prepare vendor/: the self-contained tool bundle ShotKit ships with.
// - Playwright Chromium, installed into vendor/browsers through the
//   playwright-core version pinned in package.json.
// - adb copied from the Android SDK platform-tools, pinned to ADB_BUILD.
// Safe to re-run; it only installs what is missing or mismatched.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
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
export const ADB_ZIP_URL = `https://dl.google.com/android/repository/platform-tools_r${ADB_BUILD.split('-')[0]}-win.zip`;
export const ADB_ZIP_SHA256 = '45f4d63113e895ebde0c90f194099a4676b6ac653bd28d54314a9e022bbc1a99';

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

const ADB_FILES = ['adb.exe', 'AdbWinApi.dll', 'AdbWinUsbApi.dll', 'NOTICE.txt', 'source.properties'];

/** Verify the pinned platform-tools zip by checksum before extracting it. */
export function verifyAdbZip(buffer) {
  const actual = createHash('sha256').update(buffer).digest('hex');
  if (actual !== ADB_ZIP_SHA256) {
    throw new Error(`platform-tools zip sha256 mismatch: expected ${ADB_ZIP_SHA256}, got ${actual}`);
  }
  return buffer;
}

/** Download, verify, and unpack the pinned platform-tools zip; returns its platform-tools dir. */
async function downloadAdb() {
  const res = await fetch(ADB_ZIP_URL);
  if (!res.ok) throw new Error(`cannot download ${ADB_ZIP_URL}: HTTP ${res.status}`);
  const buffer = verifyAdbZip(Buffer.from(await res.arrayBuffer()));
  const temp = path.join(os.tmpdir(), `shotkit-platform-tools-${process.pid}`);
  rmSync(temp, { recursive: true, force: true });
  mkdirSync(temp, { recursive: true });
  const zipFile = path.join(temp, 'platform-tools.zip');
  writeFileSync(zipFile, buffer);
  const res2 = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      `Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory('${zipFile.replace(/'/g, "''")}', '${temp.replace(/'/g, "''")}')`],
    { encoding: 'utf8' },
  );
  if (res2.status !== 0) throw new Error(`cannot extract ${zipFile}: ${(res2.stderr || res2.stdout || '').trim()}`);
  const dir = path.join(temp, 'platform-tools');
  if (!existsSync(path.join(dir, 'adb.exe'))) throw new Error(`downloaded zip has no platform-tools/adb.exe`);
  return { dir, temp };
}

/**
 * Copy the pinned adb (with its Windows helper DLLs and NOTICE.txt) into
 * vendor/platform-tools. Uses the Android SDK when it carries the pinned
 * build; otherwise downloads the pinned platform-tools zip so a clean
 * checkout needs no local SDK. Refuses a mismatched SDK build unless --force.
 */
async function bundleAdb({ force }) {
  const dst = path.join(VENDOR, 'platform-tools');
  const bundled = path.join(dst, 'adb.exe');
  const check = spawnSync(bundled, ['version'], { encoding: 'utf8' });
  const bundledOk = check.status === 0 && check.stdout.includes(`Version ${ADB_BUILD}`);
  if (bundledOk && existsSync(path.join(dst, 'NOTICE.txt'))) {
    return { already: true, source: 'vendor' };
  }
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || SDK_DEFAULT;
  const sdkSrc = path.join(sdk, 'platform-tools');
  let src = '';
  let temp = '';
  let source = 'download';
  if (existsSync(path.join(sdkSrc, 'adb.exe'))) {
    const incoming = spawnSync(path.join(sdkSrc, 'adb.exe'), ['version'], { encoding: 'utf8' });
    if (incoming.stdout.includes(`Version ${ADB_BUILD}`) || force) {
      src = sdkSrc;
      source = 'sdk';
    }
  }
  if (src === '') {
    const downloaded = await downloadAdb();
    src = downloaded.dir;
    temp = downloaded.temp;
  }
  try {
    const incoming = spawnSync(path.join(src, 'adb.exe'), ['version'], { encoding: 'utf8' });
    if (!incoming.stdout.includes(`Version ${ADB_BUILD}`) && !force) {
      throw new Error(`adb is not the pinned build ${ADB_BUILD}; pass --force to bundle it deliberately`);
    }
    rmSync(dst, { recursive: true, force: true });
    mkdirSync(dst, { recursive: true });
    for (const f of ADB_FILES) {
      if (existsSync(path.join(src, f))) cpSync(path.join(src, f), path.join(dst, f));
    }
    return { already: false, source };
  } finally {
    if (temp !== '') rmSync(temp, { recursive: true, force: true });
  }
}

async function main() {
  const force = process.argv.includes('--force');
  mkdirSync(VENDOR, { recursive: true });
  const chromiumPath = bundleChromium();
  const build = chromiumBuild();
  const adb = await bundleAdb({ force });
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
  console.log(`bundle ready: chromium ${build.version} (${build.revision}); adb ${versions.adb} ${adb.already ? 'already bundled' : `bundled from ${adb.source}`}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`bundle: ${error.message}`);
    process.exitCode = 1;
  });
}
