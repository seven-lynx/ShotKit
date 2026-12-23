#!/usr/bin/env node
// Render the brand mark to PNG and a multi-size Windows ICO using the bundled
// Playwright Chromium. Run after editing docs/branding/mark.svg.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SVG = path.join(ROOT, 'docs', 'branding', 'mark.svg');
const ICON_DIR = path.join(ROOT, 'assets', 'icon');
export const ICO_SIZES = [16, 32, 48, 64, 128, 256];
export const PNG_SIZE = 512;

async function renderer() {
  process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(ROOT, 'vendor', 'browsers');
  const { chromiumExecutable } = await import('../src/bundle.js');
  const exe = chromiumExecutable();
  const { chromium } = await import('playwright-core');
  return chromium.launch({ executablePath: exe });
}

async function renderSizes(browser, svgText, sizes) {
  const page = await browser.newPage();
  const out = new Map();
  for (const size of sizes) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style></head><body>${svgText}</body></html>`,
      { waitUntil: 'load' },
    );
    const png = await page.screenshot({ type: 'png', omitBackground: true });
    out.set(size, png);
  }
  await page.close();
  return out;
}

/** Pack PNG buffers into a Windows ICO container (Vista+ PNG entries). */
export function buildIco(entries) {
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);
  const directory = Buffer.alloc(16 * count);
  const payloads = [];
  let offset = 6 + 16 * count;
  entries.forEach(({ size, png }, index) => {
    const at = index * 16;
    directory.writeUInt8(size >= 256 ? 0 : size, at);
    directory.writeUInt8(size >= 256 ? 0 : size, at + 1);
    directory.writeUInt8(0, at + 2);
    directory.writeUInt8(0, at + 3);
    directory.writeUInt16LE(1, at + 4);
    directory.writeUInt16LE(32, at + 6);
    directory.writeUInt32LE(png.length, at + 8);
    directory.writeUInt32LE(offset, at + 12);
    offset += png.length;
    payloads.push(png);
  });
  return Buffer.concat([header, directory, ...payloads]);
}

async function main() {
  const svg = readFileSync(SVG, 'utf8');
  const browser = await renderer();
  let rendered;
  try {
    rendered = await renderSizes(browser, svg, [...new Set([...ICO_SIZES, PNG_SIZE])]);
  } finally {
    await browser.close();
  }
  mkdirSync(ICON_DIR, { recursive: true });
  writeFileSync(path.join(ICON_DIR, `shotkit.png`), rendered.get(PNG_SIZE));
  const ico = buildIco(ICO_SIZES.map((size) => ({ size, png: rendered.get(size) })));
  writeFileSync(path.join(ICON_DIR, `shotkit.ico`), ico);
  process.stdout.write(
    `brand: wrote assets/icon/shotkit.png (${PNG_SIZE}x${PNG_SIZE}) and assets/icon/shotkit.ico (${ICO_SIZES.join(', ')})\n`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`brand: ${error.message}\n`);
    process.exitCode = 1;
  });
}
