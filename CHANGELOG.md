# Changelog

All notable changes to ShotKit are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-21

First public release. See [docs/releases/1.0.0.md](docs/releases/1.0.0.md) for
user-facing notes, install steps, and the unsigned-release statement.

### Added

- `shotkit run` for web pages (bundled Playwright Chromium, PNG and WebM),
  Android devices (bundled adb, PNG and MP4), Windows desktops (Win32 window and
  monitor capture, PNG and WebM through the bundled ffmpeg), and Linux desktops
  (X11 and Wayland session helpers, PNG and WebM).
- One job document and one manifest contract with `schemaVersion` 1, JSON-only
  stdout under `--json`, documented exit-1 error objects, and exit-2 usage errors.
- `shotkit recipe` presets: `article`, `app-demo`, and `ci-smoke`.
- MCP stdio wrapper (`shotkit-mcp`) exposing `shotkit_run`, `shotkit_recipe`, and
  `shotkit_manifest`, plus the agent skill at `skills/shotkit/SKILL.md`.
- Composite CI action (`action.yml`) that installs a release archive, runs a
  capture, and uploads the output directory and manifest.
- Release archive build with bundled toolchains, third-party notices, and
  SHA-256 checksums, plus a clean-host install, first-run, and uninstall check.

### Notes

- Release archives for 1.0.0 are unsigned; verify `SHA256SUMS.txt` before use.
- The Linux X11 and Wayland backends pass their helper suite; a live desktop run
  is still pending and is tracked as an open question.
- macOS capture is not supported in 1.0.0.

[1.0.0]: https://github.com/seven-lynx/shotkit/releases/tag/v1.0.0
