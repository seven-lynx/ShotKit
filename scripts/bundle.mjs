// Prepare vendor/: the self-contained tool bundle ShotKit ships with.
// - Playwright Chromium, installed into vendor/browsers through the
//   playwright-core version pinned in package.json.
// Safe to re-run; it only installs what is missing.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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

function main() {
  mkdirSync(VENDOR, { recursive: true });
  const chromiumPath = bundleChromium();
  const build = chromiumBuild();
  const versions = {
    'playwright-core': PLAYWRIGHT_CORE_VERSION,
    chromium: build.revision,
    chromiumVersion: build.version,
    chromiumExecutable: chromiumPath,
  };
  writeFileSync(path.join(VENDOR, 'versions.json'), `${JSON.stringify(versions, null, 2)}\n`);
  console.log(`bundle ready: chromium ${build.version} (${build.revision})`);
}

main();
