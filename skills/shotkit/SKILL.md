---
name: shotkit
description: "Capture screenshots and short recordings of web pages, Android devices, and Windows/Linux desktops through the ShotKit CLI or its MCP wrapper. Use when: take a screenshot of a URL, record a demo clip, capture a window or monitor, make article screenshots, app demo assets, or CI smoke evidence with ShotKit."
argument-hint: "shotkit run --job <job.json> --out <dir> --json | shotkit recipe <name> --url <url> | shotkit_manifest out"
---

# ShotKit

ShotKit is a local, non-interactive capture CLI with one job document and one
JSON manifest. Use the CLI directly, or the MCP server (`node src/mcp-server.js`,
tools `shotkit_run`, `shotkit_recipe`, `shotkit_manifest`) which wraps the same
CLI. Neither needs an account, network service, or global Playwright/adb.

## Quick path

1. Build a job document. For the common cases let a recipe do it:

   ```powershell
   node src\cli.js recipe ci-smoke --url https://example.com/ --duration 3000 > ci.jobs.json
   ```

   Recipes: `article` (web desktop full-page + mobile stills), `app-demo`
   (web still + 5s clip, plus Android still + clip with `--device <serial>`),
   `ci-smoke` (web still + short 3s clip). `--duration <ms>` changes a clip
   length (100..15000).

2. Run it into an output directory you own:

   ```powershell
   node src\cli.js run --job ci.jobs.json --out out\ci --json
   ```

3. Read `out\ci\manifest.json` (or the single JSON object on stdout with
   `--json`). Every artifact has `path`, `mime`, `bytes`, `sha256`, target, and
   probed dimensions or `durationMs`; `tools` records the bundled versions.

Hand-written job files use the same contract: one CaptureJob
(`target` web|android|windows|linux, `mode` screenshot|record, plus `url`,
`device`, `window`, `display`, `durationMs`, `viewport`, `fullPage`,
`storageState`) or `{"schemaVersion":1,"jobs":[...]}` run in order into one
directory with one manifest. See `schema/job.schema.json` and
`schema/manifest.schema.json`.

## Exit codes and failures

- `0` success: `ok: true`, artifacts listed.
- `1` capture/tool failure: manifest carries
  `{"ok":false,"error":{"code","message","target"}}` and `artifacts: []`.
  Codes: `target_unreachable` (bad URL/window/display), `no_device` (Android
  serial absent), `tool_failed` (bundled tool missing or exited non-zero).
- `2` usage error: bad flags, unreadable/invalid job file, or invalid job
  fields. Fix the job; do not treat it as a capture retry.

Never claim artifacts from a failed run: quote `manifest.error` instead. Logs
and progress go to stderr; with `--json`, stdout is exactly one JSON object.

## Rules that matter

- The caller owns `--out`; ShotKit writes artifacts and `manifest.json` there
  and never deletes caller files.
- A web `storageState` path is applied to the capture and never copied into the
  output directory or echoed in the manifest. Do not paste its contents.
- Use the bundled Chromium/adb via ShotKit; do not install or call global
  Playwright/adb. Linux jobs use the session's X11/Wayland helpers.
- Windows/Linux desktop jobs take `window` (title substring, wins) or `display`
  (1-based monitor index, default 1). Linux live capture needs an X11/Wayland
  host; a missing helper is a documented exit-1 error.
- MCP: pass `job` (object) or `jobFile` (path) plus `out` to `shotkit_run`;
  inspect results with `shotkit_manifest` instead of reading artifacts by hand.
