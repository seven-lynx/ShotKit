# Operating ShotKit

ShotKit is a local-only CLI with no server, database, account, or background
service. This page records how its data is owned, backed up, restored, upgraded,
rolled back, and how errors are reported.

## Data ownership and retention

- You own every output directory you pass to `--out` and every file in it. ShotKit
  keeps no central database and writes no hidden state outside the output directory
  and its own install folder.
- Artifacts and `manifest.json` stay in the output directory until you delete them.
  Deleting the directory removes every artifact for that capture.
- The install folder contains the code, `vendor/` tools, and `vendor/versions.json`.
  It can be deleted and recreated from the release archive without affecting output.
- Each manifest records `sha256`, byte size, probed dimensions or duration, and the
  pinned tool versions that produced every artifact.

## Backup and restore

- **Backup:** copy an output directory while no capture is writing to it, for
  example `Copy-Item -Recurse out\capture backup\capture-2026-12-21`. Because
  `manifest.json` is self-describing, a backup needs no separate index or export.
- **Verify a backup:** recompute each artifact's SHA-256 and compare it with the
  `sha256` field in the backed-up `manifest.json`. There is no import step.
- **Restore:** copy the directory back to any location you choose. ShotKit does not
  look up artifacts by path, so downstream tools read the restored files directly.
- **Rebuild tools instead of backing them up:** `vendor/` can be recreated with
  `npm run bundle` from a source checkout, or by unpacking the release archive
  again. Caller-owned output directories are unaffected.

## Upgrade

- Release archives are self-contained per version. Extract a new archive into a new
  folder (or replace the old folder after keeping a copy) and point your commands
  at the new folder. No installer service or registry entry needs to run.
- Output directories are untouched by an upgrade. Re-running a job overwrites only
  that job's artifact names and always rewrites `manifest.json` in its output
  directory.
- `vendor/versions.json` records the pinned Chromium, ffmpeg, and adb builds; the
  manifest's `tools` object records what produced each artifact, so old outputs
  remain understandable after the tools move.
- The `schemaVersion` 1 job and manifest contract is frozen for 1.x. A future
  breaking change to that document would ship as a new schema version.

## Rollback and withdraw

- Version 1.0.0 is the first tagged release, so there is no earlier tag to roll back
  to yet. Keep the previous release archive folder after an upgrade; rolling back
  means running the previous folder again, and output directories survive unchanged.
- To withdraw a bad release, remove or mark the affected GitHub release and tag as
  withdrawn, keep the checksum and release notes updated with the reason, and direct
  users to the previous archive folder or version. There is no auto-update feed,
  so already-installed copies change only when you replace their folder.
- Rollback never deletes caller-owned output directories.

## Crash and error reporting

- ShotKit has no crash reporter and sends no telemetry or error data anywhere.
- On a target or tool failure the CLI exits `1` and writes the documented manifest
  object with `ok: false` and `error: { code, message, target }`, claiming no
  artifacts. With `--json`, stdout is that one JSON object and progress lines stay
  on stderr. Command-line or job-file usage errors exit `2`.
- To report a bug, open an issue as described in [SUPPORT.md](../SUPPORT.md) with
  the ShotKit version, operating system, Node.js version, a redacted job document,
  and the manifest error. Remove cookies, credentials, and `storageState` contents
  before posting.
- Security problems go through the private route in [SECURITY.md](../SECURITY.md).

## Release checks

- `npm run release` builds `dist/shotkit-<version>-windows.zip` and
  `dist/SHA256SUMS.txt`.
- `node scripts/verify-release.mjs` proves install, first run with PATH stripped to
  system directories, and uninstall from that archive while keeping caller-owned
  output.
- `node scripts/notices.mjs --check` proves `THIRD_PARTY_NOTICES.md` matches the
  pinned bundled tools and their license sources.
