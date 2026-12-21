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

with `code` one of `target_unreachable`, `no_device`, `tool_failed` (`usage` for exit-2 inputs). See [schema/](schema/) for the full interface and [docs/adr/0001-local-cli-and-bundled-toolchains.md](docs/adr/0001-local-cli-and-bundled-toolchains.md) for why the tools are bundled.

## Bundled toolchains

`npm run bundle` prepares `vendor/` from the versions pinned in the repository (see `scripts/bundle.mjs`): Playwright Chromium and its ffmpeg build (pinned via `playwright-core`) into `vendor/browsers`, and the pinned platform-tools `adb` build into `vendor/platform-tools` (from `ANDROID_HOME` when set, otherwise the default SDK location). Release archives ship `vendor/` intact; `scripts/verify-bundle.ps1 -DeviceSerial <serial>` re-checks the clean-host promise (req-8) with PATH stripped to the system directories:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify-bundle.ps1 -DeviceSerial <serial>
```

## MCP wrapper and agent skill

`src\cli.js` is the only implementation. `src\mcp-server.js` (`npm run mcp`, or the `shotkit-mcp` bin) is a dependency-free MCP stdio server over the same CLI and manifest, exposing three tools:

- `shotkit_run` - runs a job object or `jobFile` into `out` through `shotkit run --json` and returns the manifest.
- `shotkit_recipe` - builds an `article`, `app-demo`, or `ci-smoke` preset job document.
- `shotkit_manifest` - reads and summarizes an existing output directory's `manifest.json`.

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

Current version: **1.0.0** (2026-12-21). User-facing notes are in
[docs/releases/1.0.0.md](docs/releases/1.0.0.md) and the history is in
[CHANGELOG.md](CHANGELOG.md). Windows release archives ship the bundled toolchains,
third-party notices, and SHA-256 checksums; 1.0.0 archives are unsigned, so verify
the checksum before use.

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
