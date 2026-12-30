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

## Deterministic image output

- PNG has no canonical byte sequence: encoders choose filters, zlib streams, and
  metadata. ShotKit therefore re-encodes every screenshot PNG deterministically
  (filter `none`, zlib level 6, single sRGB chunk, interlace off, 8192-byte IDAT
  chunks) before hashing it, so two runs over the same pixels give equal bytes.
- The PNG metadata policy is an allowlist: required image chunks plus one sRGB
  declaration survive; `tIME`, `eXIf`, `tEXt`/`iTXt`/`zTXt`, and every other
  ancillary chunk are stripped. `pHYs` is omitted unless an explicit DPI is
  requested (96 dpi is written as 3780 pixels/metre on both axes); DPI is never
  inherited from the OS.
- Every image artifact records its encoder stack and options in the manifest
  (`artifact.encoding`, mirrored under `tools.encoders`): for PNG that is the
  Node zlib version with the pinned options above.
- WebP also has no canonical bytes and changes lossless output between libwebp
  releases. The default WebP profile is lossless on libwebp >= 1.6.0 with
  `-lossless -z 6 -exact -metadata none`: lossless encoding is pinned, `-exact`
  preserves RGB under fully transparent RGBA pixels, metadata is `none`, and
  threading stays single-threaded. Lossy WebP is opt-in only with an explicit
  quality (`-preset text -q <0-100> -m 6 -metadata none`); it is never used for
  golden pixel fixtures. WebP has no standard density chunk, so intended DPI is
  stored in the manifest (`artifact.encoding.options.dpi`) and never embedded.
- When a timestamp would otherwise be embedded, use `SOURCE_DATE_EPOCH`; the
  deterministic PNG path embeds no wall-clock value at all.

## Recording defaults

- The default recording profile is MP4 with libx264: `-preset veryfast` for live
  capture (`medium` for post-encode), CRF 23, `yuv420p`, 30 fps, and `-g 60`.
  The profile and its arguments are defined once in `src/bundle.js`
  (`recordingProfile`, `recordingFfmpegArgs`) and recorded in the manifest.
- Deterministic bytes: the profile adds `-fflags +bitexact -flags:v +bitexact`,
  `-map_metadata -1 -map_chapters -1 -write_tmcd 0`, `-movflags +faststart`,
  explicit bt709 color parameters (`colorprim=bt709:transfer=bt709:colormatrix=bt709`,
  `-colorspace bt709 -color_range tv`), and a pinned `-threads` count. Hashes
  change when the thread count changes, so two identical encodes only hash equal
  with the encoder version, thread count, and options pinned.
- Hardware encoders are an opt-in fallback, never the default: on the topic 3
  benchmark (a 6 s 1080p30 UI clip, 2026-12-22) NVENC p5 (`-rc vbr -cq 30`)
  produced 185.8 KB at 53.4 dB PSNR versus libx264 medium CRF 23 at 127.6 KB
  and 54.6 dB — about 46% more bytes for slightly lower measured quality. Choose
  NVENC/QSV only when software capture cannot hold real time on that host.
- GIF is not a recording default: the same 1080p30 clip was 1451.1 KB (about
  11x the libx264 file) and 8-bit indexed, so keep GIF as an optional embed only.

## Release checks

- `npm run release` builds `dist/shotkit-<version>-windows.zip` and
  `dist/SHA256SUMS.txt`.
- `node scripts/verify-release.mjs` proves install, first run with PATH stripped to
  system directories, and uninstall from that archive while keeping caller-owned
  output.
- `node scripts/notices.mjs --check` proves `THIRD_PARTY_NOTICES.md` matches the
  pinned bundled tools and their license sources.

## Publishing a release

The release object is three things that must agree: a git tag, a GitHub release
page, and the two assets the notes name. The version comes from `package.json`;
`v1.0.0` is the tag for 1.0.0.

1. Build and verify the archive from the commit to be tagged:
   `npm run release`, then `node scripts/verify-release.mjs`.
2. Tag it and create the page from the notes: on a clean branch that carries the
   release commit, `rundown release cut --push --notes-file docs/releases/<version>.md`
   tags `v<version>`, pushes the tag, and opens the release with those notes.
3. Attach the archive and checksums:
   `gh release upload v<version> dist/shotkit-<version>-windows.zip dist/SHA256SUMS.txt`
4. Prove the object is complete: `node scripts/verify-release-object.mjs`. It
   fails while the tag, the page, either asset, or the published archive digest
   disagrees with `dist/SHA256SUMS.txt`, and prints the digest it compared.

A release page without the archive is not a release: the install section of the
notes tells a reader to download two files, so both are uploaded in the same
sitting as the tag.
