// Web capture on bundled Playwright Chromium. One job, one context: a
// screenshot writes a PNG, a record writes a WebM of job.durationMs of page
// time. Every failure leaves as a CaptureError with one of the documented
// codes; nothing half-written is claimed in the manifest.
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describeArtifact, jobBaseName } from '../artifact.js';
import { bundlePath, chromiumExecutable, toolVersions } from '../bundle.js';
import { CaptureError } from '../errors.js';

const DEFAULT_VIEWPORT = { width: 1280, height: 720 };
const NAVIGATE_TIMEOUT_MS = 20000;

/**
 * Load playwright-core with the browser registry pinned to vendor/.
 * The env var must be set BEFORE the module is evaluated (the registry reads
 * it at import time), which is why the import is dynamic here: it keeps the
 * vendored chromium, ffmpeg, and winldd resolution independent of any
 * host-global ms-playwright directory.
 */
async function loadPlaywright() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = bundlePath('browsers');
  const mod = await import('playwright-core');
  return mod.chromium;
}

async function goto(page, url, log) {
  log(`navigating to ${url}`);
  try {
    await page.goto(url, { waitUntil: 'load', timeout: NAVIGATE_TIMEOUT_MS });
  } catch (cause) {
    const message = String(cause?.message ?? cause).split('\n')[0];
    if (/net::ERR_|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|etimedout|timed out|timeout/i.test(message)) {
      throw new CaptureError('target_unreachable', `cannot reach ${url}`, 'web');
    }
    throw new CaptureError('tool_failed', `chromium navigation failed: ${message}`, 'web');
  }
}

export async function captureWeb(job, { outDir, log }) {
  const exe = chromiumExecutable();
  const versions = toolVersions();
  const toolVersion = versions.chromiumVersion ?? versions.chromium ?? 'unknown';
  const viewport = job.viewport ?? DEFAULT_VIEWPORT;

  let storageState;
  if (job.storageState !== undefined) {
    storageState = path.resolve(job.storageState);
    if (!existsSync(storageState)) {
      throw new CaptureError('tool_failed', 'job.storageState file not found', 'web');
    }
  }

  log(`launching bundled chromium ${toolVersion}`);
  let browser;
  try {
    const chromium = await loadPlaywright();
    browser = await chromium.launch({ executablePath: exe });
  } catch (cause) {
    throw new CaptureError(
      'tool_failed',
      `bundled chromium failed to start: ${String(cause?.message ?? cause).split('\n')[0]}`,
      'web',
    );
  }

  const warnings = [];
  const artifacts = [];
  let videoDir;
  try {
    const contextOptions = { viewport };
    if (storageState !== undefined) {
      // Playwright reads the state from the caller's path; it is never copied
      // into outDir and its contents never reach the manifest.
      contextOptions.storageState = storageState;
      warnings.push('web job used a storageState file; its contents are not recorded');
    }
    if (job.mode === 'record') {
      videoDir = mkdtempSync(path.join(os.tmpdir(), 'shotkit-video-'));
      contextOptions.recordVideo = { dir: videoDir, size: viewport };
    }
    const context = await browser.newContext(contextOptions);
    const page = await context.newPage();
    await goto(page, job.url, log);

    const base = jobBaseName(job);
    if (job.mode === 'screenshot') {
      const rel = `${base}.png`;
      await page.screenshot({ path: path.join(outDir, rel), fullPage: job.fullPage === true });
      artifacts.push(
        describeArtifact(outDir, rel, { target: 'web', jobId: job.id, tool: 'chromium', toolVersion }),
      );
    } else {
      await page.waitForTimeout(job.durationMs);
      await context.close();
      const source = await page.video().path();
      const rel = `${base}.webm`;
      copyFileSync(source, path.join(outDir, rel));
      artifacts.push(
        describeArtifact(outDir, rel, { target: 'web', jobId: job.id, tool: 'chromium', toolVersion }),
      );
    }
  } finally {
    if (videoDir !== undefined) rmSync(videoDir, { recursive: true, force: true });
    await browser.close().catch(() => {});
  }

  return {
    artifacts,
    warnings,
    tools: {
      'playwright-core': versions['playwright-core'] ?? 'unknown',
      chromium: versions.chromium ?? 'unknown',
    },
  };
}
