# Changelog

All notable changes to ShotKit are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

## [Unreleased]

- No changes yet since `v1.0.1`.

## [1.0.1] - 2026-12-31

The work after `v1.0.0` (`8be33dd`, 2026-12-21), published as 1.0.1. The download
page serves this version, so an archive fetched today carries these changes. See
`PLAN.md` for the contract this work is written against.

### Fixed

- The MCP server reports the version `package.json` carries instead of a hardcoded
  `0.0.0`, so a client connecting to a release is told that release's version
  (`shotkit-mcp`, the manifest's `toolVersion`). The version is one read at startup,
  pinned by a test.
- `shotkit_manifest` summarizes the manifest by projection of
  `schema/manifest.schema.json` rather than by rebuild: `sha256`, `createdAt`, `tool`,
  `toolVersion`, `window` and `display` are no longer dropped from every artifact,
  `tools` carries only the version keys the schema allows, and a summarized `error`
  keeps the schema's keys and never a `target` with no allowed value. The `initialize`
  reply says what the projection returns and names `shotkit_run` for the full
  manifest.
- The release check compares the tag on its commit, not on the tag object, so a
  correct annotated tag no longer reads as the wrong commit.
- An Android `record` accepts a short-clip warning from the device's own duration
  probe instead of failing on it, and reports the duration in `manifest.warnings`.

### Changed

- `docs/user-guide.md` quotes this tree: the stated version is 1.0.0 with its release
  tag, the exit codes are the ones `src/cli.js` exits (0 done, 1 a check or verify
  failed, 2 usage or environment error), the section 6 environment list separates what
  a capture reads from what the suite reads, and every plan citation names a statement
  in `PLAN.md`.
- Every user-guide citation that named no identifier now names the one its line
  holds (`DEFAULT_VIEWPORT`, `RECORD_FPS`, `NAVIGATE_TIMEOUT_MS`, `ERROR_CODES`,
  `recordVideo`, `release`), so a reader can check the sentence.
- A new `PLAN.md` at the repository root is the product brief: user, problem,
  appetite, non-goals, data, interfaces (`req-1` to `req-11`), risks, done,
  verification and the first slice. `npm test` runs its contract check.
- `docs/launch.md` drafts the first-release announcement: audience, channel, date,
  assets, success measure and rollback, with the owner fields marked as the owner's.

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
[1.0.1]: https://github.com/seven-lynx/shotkit/releases/tag/v1.0.1
[Unreleased]: https://github.com/seven-lynx/shotkit/compare/v1.0.1...HEAD
