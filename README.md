# ShotKit

![progress](docs/badges/progress.svg)

ShotKit is a local-first screenshot and short-recording CLI for people, agents, and CI. It captures web pages, Android devices, and the Windows and Linux desktops through one non-interactive job contract and returns one JSON manifest.

## Why ShotKit

Capturing product screenshots and demo clips usually means remembering several tools, flags, and device steps across Playwright, adb, and native capture utilities. ShotKit bundles the tools it needs and makes failures explicit, so an agent can run one command and trust the resulting files.

## Usage

```powershell
node src\cli.js run --job job.json --out out\capture --json
```

With `--json`, stdout is exactly one JSON object (the manifest); all logs go to stderr. The exit code is the contract: `0` success, `1` target or tool failure with a documented error object, `2` command-line or job-file usage error.

A job file holds one capture:

```json
{ "id": "hero", "target": "web", "mode": "screenshot", "url": "https://example.com/", "viewport": { "width": 1280, "height": 800 } }
```

Or a document of jobs that share one output directory and one manifest (`examples/demo.jobs.json` is a ready-made web + Android demo):

```json
{ "schemaVersion": 1, "jobs": [
  { "id": "web-still", "target": "web", "mode": "screenshot", "url": "https://example.com/" },
  { "id": "phone-clip", "target": "android", "mode": "record", "device": "<serial>", "durationMs": 5000 }
] }
```

`target` is `web` (bundled Playwright Chromium), `android` (bundled adb, device serial required), `windows` (native Win32 capture: `window` picks the topmost visible window whose title contains the string, `display` names a 1-based monitor, default primary), or `linux` (the session's own X11 or Wayland helpers behind the same `window`/`display` options). `mode` is `screenshot` (PNG) or `record` (WebM on web, Windows, and Linux, MP4 on Android; `durationMs` up to 15000); Windows recording uses the bundled ffmpeg to encode frames captured through the same Win32 calls. Web jobs may name a Playwright `storageState` file; it is applied to the capture but never copied into the output directory or echoed in the manifest.

Linux helpers use the session's tools, not a bundled binary: X11 drives xrandr or xdpyinfo, xdotool and xwininfo, ImageMagick `import` or `scrot`, and ffmpeg x11grab; Wayland drives wlr-randr or swaymsg for outputs, swaymsg or hyprctl for window geometry, `grim` (with a `gnome-screenshot` fallback for a full-screen still), and `wf-recorder` with `timeout` for clips. A missing session, a window title that matches nothing, a display index out of range, or a missing helper fails with the documented error object.

## Recipes

`shotkit recipe <name> --url <url>` prints a ready-to-run job document to stdout; write it to a file and pass it to `run`. Presets cover the common cases without hand-writing JSON:

- `article` - article screenshots: a full-page desktop still (1280x800) and a mobile still (390x844) of one page.
- `app-demo` - app demo: a web still and 5s clip, plus an Android still and clip when `--device <serial>` is given (`--duration <ms>` changes the clip length).
- `ci-smoke` - CI smoke evidence: a web still and a short 3s clip (`--duration <ms>` changes it).

```powershell
node src\cli.js recipe ci-smoke --url https://example.com/ --duration 3000 > ci.jobs.json
node src\cli.js run --job ci.jobs.json --out out\ci --json
```

The manifest (`out\capture\manifest.json`) lists every artifact with `path`, `mime`, `bytes`, `sha256`, probed `width`/`height`, probed `durationMs` for videos, the target, and the pinned tool versions that produced it. Failures look like:

```json
{ "ok": false, "artifacts": [], "error": { "code": "target_unreachable", "message": "...", "target": "web" } }
```

with `code` one of `target_unreachable`, `no_device`, `tool_failed` (`usage` for exit-2 inputs). See [schema/](schema/) for the full interface and [docs/adr/0001-local-cli-and-bundled-toolchains.md](docs/adr/0001-local-cli-and-bundled-toolchains.md) for why the tools are bundled, and [docs/user-guide.md](docs/user-guide.md) for the human user guide.

## Install and requirements

Requires Node.js 22 or newer. There are two supported install paths:

- **Release archive (Windows):** download `shotkit-<version>-windows.zip` and
  `SHA256SUMS.txt`, verify the checksum, and extract the folder. The archive ships
  Playwright Chromium, ffmpeg, and adb, so no `npm install`, no `npm run bundle`,
  no Android SDK, and no global Playwright or adb are needed. Run it as
  `node shotkit-<version>\src\cli.js run --job <job.json> --out <dir> --json`.
- **Source checkout:** `npm install` then `npm run bundle`, which installs the
  pinned Chromium and either copies the pinned adb from `ANDROID_HOME` or the
  default SDK location or downloads the pinned platform-tools zip and verifies
  its SHA-256. Then run `node src\cli.js`.

The Android live tests need an attached device or emulator; Linux uses the
session's helpers and its helper suite runs on any host. See
[docs/releases/1.0.1.md](docs/releases/1.0.1.md) for archive install steps and
[docs/operations.md](docs/operations.md) for data ownership, backup, upgrade,
and rollback guidance.

## Bundled toolchains

`npm run bundle` prepares `vendor/` from the versions pinned in the repository (see `scripts/bundle.mjs`): Playwright Chromium and its ffmpeg build (pinned via `playwright-core`) into `vendor/browsers`, and the pinned platform-tools `adb` build into `vendor/platform-tools` (from `ANDROID_HOME` when it carries the pinned build, otherwise the pinned platform-tools zip is downloaded and verified). Release archives ship `vendor/` intact; `scripts/verify-bundle.ps1 -DeviceSerial <serial>` re-checks the clean-host promise (req-8) with PATH stripped to the system directories:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-bundle.ps1 -DeviceSerial <serial>
```

## MCP wrapper and agent skill

`src\cli.js` is the only implementation. `src\mcp-server.js` (`npm run mcp`, or the `shotkit-mcp` bin) is a dependency-free MCP stdio server over the same CLI and manifest, exposing three tools:

- `shotkit_run` - runs a job object or `jobFile` into `out` through `shotkit run --json` and returns the manifest.
- `shotkit_recipe` - builds an `article`, `app-demo`, or `ci-smoke` preset job document.
- `shotkit_manifest` - reads an output directory's `manifest.json` and returns a summary
  projected onto `schema/manifest.schema.json`: every artifact field the schema names,
  the pinned tool versions, and the error object. `shotkit_run` returns the CLI manifest
  unedited, so read that one when you want the whole record.

Point an MCP client at it with the absolute path to `src/mcp-server.js`:

```json
{
  "mcpServers": {
    "shotkit": { "command": "node", "args": ["C:\\path\\to\\shotkit\\src\\mcp-server.js"] }
  }
}
```

The agent skill that explains when and how to call the CLI or MCP tools ships at `skills/shotkit/SKILL.md`.

## CI action

`action.yml` is a composite GitHub action that installs a ShotKit release archive, runs one capture, and uploads the output directory (artifacts plus `manifest.json`) as a workflow artifact. Pass `job` (a job file path) or `recipe` + `url` (plus optional `device` and `duration-ms`); `version` or `archive-url` picks the archive (release asset names are matched to the runner OS, or pass an explicit `.zip`/`.tar.gz`/`.tgz`). Outputs are `root`, `out`, and `manifest`.

```yaml
- uses: seven-lynx/shotkit@main
  with:
    recipe: ci-smoke
    url: https://example.com/
    duration-ms: 2000
    artifact-name: shotkit-smoke
```

A complete workflow, including reading the manifest, is in `examples/ci/shotkit-smoke.yml`.

## Demo

One command captures a public page still + 5s clip and an Android still + 5s clip into one folder with one manifest:

```powershell
node src\cli.js run --job examples\demo.jobs.json --out demo --json
```

## Release

Current version: **1.0.1** (2026-12-31). User-facing notes are in
[docs/releases/1.0.1.md](docs/releases/1.0.1.md) and the history is in
[CHANGELOG.md](CHANGELOG.md). Windows release archives ship the bundled toolchains,
third-party notices, and SHA-256 checksums; 1.0.1 archives are unsigned, so verify
the checksum before use. Operational guidance is in
[docs/operations.md](docs/operations.md).

## Privacy and telemetry

ShotKit has **no telemetry**, no analytics, no crash uploader, no accounts, and no
hosted service. It does not send your job documents, manifests, output files, or
usage data anywhere.

- The only network connections during a capture are to the target URL you name in
  a web job. Desktop and Android captures stay local.
- `npm install` and `npm run bundle` download the pinned dependencies and tools
  from npm and from Google's platform-tools download endpoint when no SDK is
  present; the CI action downloads a release archive from GitHub unless you pass
  `archive-url`.
- Artifacts and `manifest.json` are written only to the output directory you own,
  and `storageState` files are applied to the browser but never copied into the
  output directory or echoed in the manifest or stdout.
- To remove all ShotKit files, delete the output directories you created and the
  install or checkout folder; there is no central database or hidden state to
  clean up.

## Troubleshooting

- **`tool_failed` with a missing bundle message:** run `npm run bundle` in the
  source checkout, or use the release archive which already carries `vendor/`.
  Confirm `vendor/versions.json` exists.
- **`no_device`:** the serial is absent, offline, or unauthorized. Check
  `vendor\platform-tools\adb.exe devices`, authorize the USB debugging prompt, or
  pass the serial shown in state `device`.
- **`target_unreachable`:** check the web URL; for desktop jobs confirm the window
  title substring is visible or the 1-based `display` index exists. Linux jobs also
  fail this way when a required session helper is missing.
- **Exit code 2 with a usage error:** check the job file against `schema/` and the
  flag names. With `--json`, usage errors are still one JSON object on stdout.
- **Clean-host failures:** PATH must allow `node.exe`; no global Playwright or adb
  is used because the bundled tools under `vendor/` are launched directly.
- **A capture is slow or times out:** request a shorter `durationMs` (maximum
  15000) and keep one job per manifest small; stderr carries the progress log.
- **Manifest or checksum questions:** `manifest.json` lists each artifact's
  `sha256`; compare it with a file hash to verify a copy. See
  [docs/operations.md](docs/operations.md) for backup and restore steps.

## Support

ShotKit is community-supported with no paid support or SLA. Open an issue at
https://github.com/seven-lynx/shotkit/issues following [SUPPORT.md](SUPPORT.md),
and report security problems privately through [SECURITY.md](SECURITY.md).

## Development

Requires Node.js 22 or newer.

```powershell
npm install
npm run bundle   # pins Playwright Chromium and adb into vendor/
npm test         # contract + real-capture checks (needs an Android device attached; Linux helpers use a fake runner on any host)
node rundown.mjs brief
```

The generated `rundown.mjs`, `.cmd`, and `.ps1` wrappers call the local rundown tool; `.rundown/` is clone-local and never committed.

## License

MIT. See [LICENSE](LICENSE).
