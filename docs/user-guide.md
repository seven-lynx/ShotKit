# ShotKit user guide

ShotKit captures screenshots and short screen recordings of web pages, Android
devices, and Windows/Linux desktops through one CLI and returns one JSON manifest.

This guide is a draft. Facts trace to source (`path:line`) or to a command run in
this checkout; see section 12.

## Table of contents

1. [What this tool is](#1-what-this-tool-is)
2. [Install and requirements](#2-install-and-requirements)
3. [Quick start](#3-quick-start)
4. [Concepts and data model](#4-concepts-and-data-model)
5. [Command reference](#5-command-reference)
6. [Configuration and environment](#6-configuration-and-environment)
7. [Input and output formats](#7-input-and-output-formats)
8. [Typical workflows and recipes](#8-typical-workflows-and-recipes)
9. [Errors and troubleshooting](#9-errors-and-troubleshooting)
10. [Limits, guarantees and caveats](#10-limits-guarantees-and-caveats)
11. [For skill authors](#11-for-skill-authors)
12. [Proof appendix](#12-proof-appendix)

## 1. What this tool is

ShotKit is a local-first, non-interactive command line tool. You give it a job
document that names a target and a mode; it captures files and writes one JSON
manifest describing them (README.md:1-5).

- Who it is for: a solo developer writing articles or project docs, and an agent or
  CI that calls ShotKit on their behalf (docs/plan.md:3).
- Problem it solves: bundling the capture tools (Playwright, adb, native desktop
  capture) behind one contract and making failures explicit, so one command produces
  trusted files (README.md:7-8).
- Targets: `web` (bundled Playwright Chromium), `android` (bundled adb), `windows`
  (native Win32/GDI capture), `linux` (session X11/Wayland helpers) (README.md:34).
- Modes: `screenshot` (PNG) or `record` (WebM on web/windows/linux, MP4 on Android)
  (README.md:34).

Not goals (docs/plan.md:5-11): no live streaming or hosted upload, no editor or
annotation or OCR or diff, no custom capture engine, no GUI in v1, no general RPA
runner. Desktop capture was a later slice (Phase 2) but is implemented in this
checkout.

- Repository URL: https://github.com/seven-lynx/shotkit (git remote, quoted below).
- License: MIT, Copyright (c) 2026 seven-lynx (LICENSE).
- Current version: `1.0.0`, tagged `v1.0.0` and published with the Windows archive
  and `SHA256SUMS.txt`; see
  [docs/releases/1.0.0.md](releases/1.0.0.md) for install steps and caveats
  (package.json `"version"`).

```
origin  https://github.com/seven-lynx/shotkit.git (fetch)
origin  https://github.com/seven-lynx/shotkit.git (push)
```

## 2. Install and requirements

- Runtime: Node.js 22 or newer (package.json `"engines": {"node": ">=22"}`). The
  checkout was verified on node v24.24.0 (quoted below).
- OS support: Windows (bundled tools), Linux (session helpers). The CI action runs on
  any runner; macOS archive selection exists in scripts/ci-install.mjs but there is no
  macOS capture backend, so macOS capture is unverified and unsupported.
- The only npm dependency is `playwright-core` pinned to `1.66.1` (package.json
  `dependencies`). ShotKit does not use a global Playwright or adb; the tools live in
  `vendor/`.

Install and build (README.md Development section):

```
npm install
npm run bundle   # pins Playwright Chromium and adb into vendor/
npm test         # contract + real-capture checks
```

`npm run bundle` runs scripts/bundle.mjs, which installs pinned Chromium into
`vendor/browsers` and copies pinned adb (`adb.exe`, `AdbWinApi.dll`,
`AdbWinUsbApi.dll`) into `vendor/platform-tools` (scripts/bundle.mjs:1-5, 60-80).

Install from the release (Windows, no toolchain build): download
`shotkit-1.0.0-windows.zip` and `SHA256SUMS.txt` from the
[v1.0.0 release page](https://github.com/seven-lynx/shotkit/releases/tag/v1.0.0),
verify the archive checksum against `SHA256SUMS.txt`, extract it, and run
`node shotkit-1.0.0\src\cli.js`. The archive carries Playwright Chromium, ffmpeg,
and adb, so `npm install` and `npm run bundle` are not needed; the archive is
unsigned, and the release page publishes the checksums for that reason
(docs/releases/1.0.0.md).

Offline behavior: after `npm install` and `npm run bundle`, captures run offline. A
missing bundle is a documented `tool_failed` error, never a silent download
(src/bundle.js:36-42 for adb, :78-87 for ffmpeg, :99-106 for Chromium).

One command to check the install works:

```
$ node src\cli.js --help
usage: shotkit run --job <job.json> --out <dir> [--json]
       shotkit recipe <article|app-demo|ci-smoke> --url <url> [--device <serial>] [--duration <ms>]
```

```
$ node --version
v24.24.0
```

## 3. Quick start

Smallest end-to-end flow (no device needed; the web backend uses bundled Chromium):

```
node src\cli.js recipe ci-smoke --url https://example.com/ > ci.jobs.json
node src\cli.js run --job ci.jobs.json --out out\ci --json
```

`recipe` prints a schemaVersion 1 job document (the exact output is in section 7).
`run` writes `out\ci\manifest.json` plus the artifacts. With `--json`, stdout is
exactly one JSON object (the manifest) and all logs go to stderr (src/cli.js:9,
196-200).

The manifest lists every artifact with `path`, `kind`, `mime`, `bytes`, `sha256`,
probed `width`/`height` (and `durationMs` for video), `target`, and the pinned tool
versions under `tools` (`tools`, src/manifest.js:20; the artifact fields are
schema/manifest.schema.json `$defs/artifact`, and README.md:51 lists them in prose).

A failure looks like (README.md:45-49):

```
{ "ok": false, "artifacts": [], "error": { "code": "target_unreachable", "message": "...", "target": "web" } }
```

## 4. Concepts and data model

- CaptureJob: one capture. Fields `id`, `target`, `mode`, plus target options `url`,
  `durationMs`, `viewport`, `fullPage`, `storageState`, `device`, `window`, `display`
  (`JOB_KEYS`, src/jobdoc.js:8; schema/job.schema.json).
- Job document: the `--job` file. Exactly one CaptureJob, or
  `{ "schemaVersion": 1, "jobs": [ ... ] }`, which runs in order into one directory
  with one manifest (src/jobdoc.js:117-140; schema/jobdoc.schema.json).
- Artifact: a produced file described by `path`, `kind`, `mime`, `bytes`, `sha256`,
  `width`/`height` or `durationMs`, `target`, `createdAt`, `tool`, `toolVersion`
  (schema/manifest.schema.json `$defs/artifact`).
- Manifest: `schemaVersion`, `job` (single) or `jobs` (multi), `ok`, `artifacts`,
  `warnings`, `error`, `tools` (src/manifest.js:9-45).
- Recipe: a named preset that builds a job document; presets are `article`,
  `app-demo`, `ci-smoke` (`buildRecipe`, src/recipes.js:112).
- vendor bundle: the self-contained toolchain (`vendor/browsers` for Chromium and
  ffmpeg, `vendor/platform-tools` for adb) plus `vendor/versions.json`
  (`VENDOR`, src/bundle.js:13).
- storageState: an optional Playwright auth-state file applied to a web capture. It is
  never copied into the output or echoed in the manifest (src/web.js, section 7).

Where state lives on disk: ShotKit keeps no central database. The caller owns the
output directory; artifacts stay there until deleted, and deleting the directory
removes everything (docs/plan.md:18-20). Authored vs derived: the job file is
authored; the artifacts and `manifest.json` are derived. Reset or clean: delete the
output directory, or delete `vendor/` and re-run `npm run bundle`. `vendor/`,
`node_modules/`, `demo/`, and `.rundown/` are gitignored (.gitignore).

Data flow:

```
job.json --(shotkit run)--> [web|android|windows|linux backend] --> out/
                                                                  |-- artifact(s)
                                                                  `-- manifest.json
```

## 5. Command reference

There are two verbs plus help. All flags are literal and case-sensitive; there are no
short-flag aliases except `-h` for `--help`.

### `shotkit run --job <job.json> --out <dir> [--json]`

Source: src/cli.js:30-53.

- `--job <path>`: required. Path to the job file (one CaptureJob or a multi-job
  document). Missing -> exit 2 `--job is required.` (src/cli.js:51).
- `--out <dir>`: required. Output directory; created recursively if absent. Must not
  be an existing file (src/cli.js:52, 123-131).
- `--json`: optional. stdout becomes exactly one JSON object (the manifest); without
  it, stdout is a one-line summary (src/cli.js:196-200). Logs always go to stderr.

### `shotkit recipe <article|app-demo|ci-smoke> --url <url> [--device <serial>] [--duration <ms>]`

Source: src/cli.js:58-87.

- Positional `<name>`: required, one of `article`, `app-demo`, `ci-smoke`
  (src/recipes.js:93 `RECIPE_NAMES`). Unknown name -> exit 2.
- `--url <url>`: required; must match `^https?://` (src/recipes.js:7, 113-115).
- `--device <serial>`: optional; only `app-demo` accepts it (src/recipes.js:116-118).
- `--duration <ms>`: optional; only `app-demo` and `ci-smoke` accept it; must be a
  positive integer string, validated to 100..15000 (`parseRecipeArgs`, src/cli.js:56,
  src/recipes.js:119-121, 125-133).
- `--json` is accepted by the parser, but `recipe` output is already one JSON document
  to stdout (src/cli.js:192-193).

Defaults (all verified in source):

- Web viewport default: `{ width: 1280, height: 720 }` (`DEFAULT_VIEWPORT`, src/backends/web.js:13).
- Web `fullPage` default: false (src/backends/web.js:88 passes `fullPage === true`).
- `durationMs` bounds: min 100, max 15000 (src/jobdoc.js:5-6).
- Desktop `display` default: 1 (primary); `window` wins over `display`
  (schema/job.schema.json `window`/`display` descriptions;
  src/backends/windows.js:75-76).
- Record fps: 8 for Windows and Linux (`RECORD_FPS`, src/backends/windows.js:22,
  src/backends/linux.js:16).
- Web navigation timeout: 20000 ms (`NAVIGATE_TIMEOUT_MS`, src/backends/web.js:14).

Exit codes (src/cli.js:4-8, 201, 209, 225):

- `0`: done; the capture succeeded, a capture check passed, or `--help` printed.
- `1`: a check or verify failed - a target or tool failure - and the manifest carries
  `{ok:false, error:{code,message,target}}`.
- `2`: a usage or environment error: the command line or the job document is wrong.

Error `code` values: `target_unreachable`, `no_device`, `tool_failed` for exit 1
(`ERROR_CODES`, src/errors.js:18). `usage` appears only in the `--json` usage-failure object on
exit 2 (src/manifest.js:36-44) and in the manifest schema enum
(schema/manifest.schema.json error.code). Verified usage output:

```
$ node src\cli.js run --json
{"schemaVersion":1,"ok":false,"artifacts":[],"warnings":[],"error":{"code":"usage","message":"--job is required. usage: ..."},"tools":{}}
EXIT=2
```

Idempotence and dry-run: there is no `--dry-run`. `run` overwrites the output file
only for that job's own artifact name and always rewrites `manifest.json`; re-running
the same job re-captures and overwrites its own files. `recipe` is naturally a
dry-run (it only prints JSON, no capture). `npm run bundle` is safe to re-run
(scripts/bundle.mjs:5).

## 6. Configuration and environment

- There is no config file and no `.env`. Configuration is the job document plus
  flags.
- Every variable the tree reads is listed here, and `test/user-guide-env.test.js`
  fails when a read in `src`, `scripts`, or `test` is missing from this section or a
  name printed here is read by no file.

A capture reads two variables, both of them at install time, never per job:

- `ANDROID_HOME` / `ANDROID_SDK_ROOT`: read only by scripts/bundle.mjs to locate the
  SDK platform-tools to copy adb from (scripts/bundle.mjs:66). Not used at capture
  time.
- `PLAYWRIGHT_BROWSERS_PATH`: ShotKit writes this one itself, to `vendor/browsers`,
  before it loads playwright-core (src/backends/web.js:24). You do not set it, and a
  value you export is overwritten for the child process.

The release and CI helpers read two, so a pipeline needs them and a desktop user does
not:

- `GITHUB_TOKEN` and `GITHUB_OUTPUT`: read only by the CI scripts ci-install.mjs and
  ci-run.mjs (`release`, scripts/ci-install.mjs:159, scripts/ci-run.mjs:48).

The test suite reads three, and only when you run it:

- `SHOTKIT_SKIP_DEVICE_TESTS`: set it to `1` and the Android cases skip instead of
  failing on a host with no phone attached; `test/helpers/device.js:22` is the read.
  CI sets it, which is why a runner with no device is green.
- `SHOTKIT_TEST_SERIAL`: names the serial to drive when more than one device is
  attached; unset, the suite takes the first one `adb devices` lists in state
  `device` (`test/cli-android.test.js:115`).
- `PLAYWRIGHT_BROWSERS_PATH` is listed above because the tool writes it; the suite
  inherits the same value.

Shell form, POSIX then Windows:

```
SHOTKIT_SKIP_DEVICE_TESTS=1 npm test
$env:SHOTKIT_SKIP_DEVICE_TESTS = '1'; npm test
```

- Precedence: `--job` flags override any script-level defaults; the bundle pins
  versions in code (scripts/bundle.mjs:18-21) and records them in
  `vendor/versions.json` at bundle time.
- Scope: everything is per-checkout or per-project; there is no machine-global config.
- Gitignored or local-only (.gitignore): `/.rundown/`, `node_modules/`, `/vendor/`,
  `/demo/`. The bundle is a build artifact, not committed source.

## 7. Input and output formats

Three frozen JSON schemas, all draft 2020-12, all `schemaVersion` 1:

- `schema/job.schema.json` - one CaptureJob. `required: ["target","mode"]`; `target`
  enum `web|android|windows|linux`; `mode` enum `screenshot|record`; conditional
  requires: web -> `url`, android -> `device`, record -> `durationMs`; field validity
  per target is enforced by `allOf`/`not` blocks.
- `schema/jobdoc.schema.json` - `oneOf` [single job, multi-job
  `{schemaVersion, jobs}`].
- `schema/manifest.schema.json` - the manifest. `required: ["schemaVersion","ok",
  "artifacts","warnings","error","tools"]`. Artifact mime enum: `image/png`,
  `video/webm`, `video/mp4`; `kind` enum `image|video`; `sha256` pattern
  `^[0-9a-f]{64}$`.

Artifact mime mapping by extension (src/artifact.js:11-15): `.png -> image/png`,
`.webm -> video/webm`, `.mp4 -> video/mp4`. Unknown extensions raise an error.

storageState redaction: the manifest echoes the accepted job with `storageState`
replaced by boolean `true` (src/jobdoc.js:100-107 `jobEcho`), and the state file is
never copied into outDir (src/backends/web.js:60-66, 78-82; README.md:16). The run
records a warning `web job used a storageState file; its contents are not recorded`
(`recordVideo`, src/backends/web.js:82).

Real recipe output (command run in this checkout, quoted):

```
$ node src\cli.js recipe ci-smoke --url https://example.com/
{
  "schemaVersion": 1,
  "jobs": [
    { "id": "smoke-still", "target": "web", "mode": "screenshot",
      "url": "https://example.com/", "viewport": { "width": 1280, "height": 720 } },
    { "id": "smoke-clip", "target": "web", "mode": "record",
      "url": "https://example.com/", "durationMs": 3000,
      "viewport": { "width": 1280, "height": 720 } }
  ]
}
EXIT=0
```

## 8. Typical workflows and recipes

Presets (src/recipes.js:9-91; outputs verified by running them):

- `article`: full-page desktop still (1280x800, `fullPage:true`) + mobile still
  (390x844) of one page. Takes no `--device`/`--duration`.
- `app-demo`: web still + web clip (default 5000 ms) and, when `--device` is given, an
  Android still + Android clip. Default clip 5000 ms.
- `ci-smoke`: web still + web clip of one URL. Default clip 3000 ms (1280x720).

First use (from an empty checkout):

```
npm install
npm run bundle
node src\cli.js recipe ci-smoke --url https://example.com/ > ci.jobs.json
node src\cli.js run --job ci.jobs.json --out out\ci --json
```

Daily loop: edit the job file -> `node src\cli.js run --job my.jobs.json --out out\day1 --json`
-> read `out\day1\manifest.json`.

Ready-made demo (web still + 5s clip + Android still + 5s clip; needs a device whose
serial you edit into the file, examples/demo.jobs.json):

```
node src\cli.js run --job examples\demo.jobs.json --out demo --json
```

Recovery or clean: delete the output directory to discard artifacts; delete `vendor/`
and re-run `npm run bundle` if tools are missing. There is no uninstall step beyond
removing the directory.

Automation: the composite GitHub action (action.yml) installs a release archive, runs
one capture (`job` or `recipe`+`url`), and uploads the output as a workflow artifact.
Inputs: `job`, `recipe`, `url`, `device`, `duration-ms`, `out` (default
`shotkit-out`), `version` (default `latest`), `archive-url`, `repository` (default
`seven-lynx/shotkit`), `artifact-name` (default `shotkit-capture`), `retention-days`
(default `14`), `upload` (default `true`). Outputs: `root`, `out`, `manifest`. Example
workflow: examples/ci/shotkit-smoke.yml.

MCP wrapper: `src/mcp-server.js` (bin `shotkit-mcp`, or `npm run mcp`) is a
dependency-free stdio MCP server over the same CLI, exposing `shotkit_run`,
`shotkit_recipe`, `shotkit_manifest` (src/mcp-server.js:23-96). Supported protocol
versions: `2025-06-18`, `2025-03-26`, `2024-11-05` (src/mcp-server.js:18).

## 9. Errors and troubleshooting

Exit-1 codes -> cause -> fix:

- `target_unreachable`: bad URL or unreachable host (web), a window title that matches
  nothing, or a display index out of range (windows/linux). Fix the URL, window title,
  or display index (src/backends/web.js:37-38, src/backends/windows.js:25-27,
  src/backends/linux-x11.js:44-47).
- `no_device`: the Android serial is not shown as `device` by `adb devices` (absent,
  offline, or unauthorized). Fix the serial or authorize the device
  (src/backends/android.js:66-77).
- `tool_failed`: a bundled tool is missing or exited non-zero, a backend crashed, or a
  validation of the produced media failed. Fix: `npm run bundle` if a tool is missing,
  otherwise read the message (src/bundle.js:36-42, 78-87, 99-106; src/cli.js:143-150).

Exit-2 (usage) messages -> cause -> fix (all quote the same USAGE_TEXT):

- `--job is required.` / `--out is required.`: missing required flag (src/cli.js:51-52).
- `cannot read job file "...": ...`: job path unreadable (src/cli.js:119).
- `job file is not valid JSON: ...`: malformed JSON (src/jobdoc.js:122).
- `job document schemaVersion must be 1`: wrong schemaVersion (src/jobdoc.js:126).
- `unknown job field "..."` / `job field "..." is not valid for target "..."`
  (src/jobdoc.js:44-46, 58-61).
- `job.target must be "web", "android", "windows", or "linux"` (src/jobdoc.js:49-51).
- `job.mode must be "screenshot" or "record"` (src/jobdoc.js:52-54).
- `record job.durationMs must be an integer between 100 and 15000`
  (src/jobdoc.js:104-105).
- `unknown recipe "..."`: pick one of `article, app-demo, ci-smoke`
  (src/recipes.js:109-111; verified `EXIT=2`).
- `--duration must be a positive integer in milliseconds` (src/cli.js:70-72; verified).

Where evidence lives: the exit code, stdout/stderr, and the written `manifest.json`.
Logs and progress always go to stderr (prefixed `shotkit: `); with `--json`, stdout is
only the one JSON object (src/cli.js:108, 196-200). There is no separate log file.

## 10. Limits, guarantees and caveats

- Deterministic contract: the same job produces the same artifact paths and a
  schemaVersion 1 manifest; the exit code and error shape are the interface
  (src/cli.js:4-9).
- Side effects: `run` writes into `--out` (artifacts + `manifest.json`) and creates
  the directory if missing; it never deletes caller files there (skills/shotkit/SKILL.md
  "Rules that matter"). `recipe` has no side effects.
- Hard limits: `durationMs` 100..15000 (src/jobdoc.js:5-6); Android screenrecord caps
  at 15 s (src/backends/android.js:13, 130); Windows screenshot/record timeouts
  25000/60000 ms (src/backends/windows.js:20-21); web navigation timeout 20000 ms
  (`NAVIGATE_TIMEOUT_MS`, src/backends/web.js:14). Recordings are VP9 WebM (web/windows/linux) or MP4
  (Android); desktop framerate is 8 fps.
- Platform caveats: the Windows backend runs only on win32; the Linux backend only on
  Linux (src/backends/windows.js:62-64, src/backends/linux.js:65-68). Linux uses the
  session's own helpers (no bundled binary) and requires an X11 or Wayland session;
  missing helpers are documented failures, never downloads (README.md:18-21,
  src/backends/linux.js:78-85). A live Linux host capture is still pending in the plan
  (docs/plan.md "Done"; req-11 awaits a live run), so mark live Linux capture as
  unverified.
- Cleanup or uninstall: remove the output directory to delete artifacts; there is no
  central state or uninstaller (docs/plan.md:18-20).
- Version caveat: package.json is `1.0.0` and `v1.0.0` is published, so the CI
  action's `version: latest` path has a release to resolve. It has not been
  exercised in a workflow run from this checkout (docs/releases/1.0.0.md).

## 11. For skill authors

- Verbs an agent calls: `run` (execute a capture), `recipe` (build a preset document),
  and the MCP tools `shotkit_run`, `shotkit_recipe`, `shotkit_manifest`
  (src/mcp-server.js:23-96). The MCP server spawns the CLI; it holds no capture logic
  (src/mcp-server.js:1-5).
- Never invent flags: the parser rejects any unknown flag with exit 2 (src/cli.js:48,
  78). There are no hidden verbs.
- Never call global Playwright or adb: use the bundled binaries through the CLI. Linux
  jobs use the session's helpers (skills/shotkit/SKILL.md "Rules that matter").
- Never claim artifacts from a failed run: read `manifest.error` and honor
  `artifacts: []` on failure (src/manifest.js:25-37).
- Never leak a storageState path or contents (src/jobdoc.js:100-107).
- Gates: exit code (0/1/2), the manifest `ok` flag, and `manifest.error.code`.
- Source of truth: the frozen schemas in `schema/` plus `src/cli.js`; docs/plan.md is
  the contract description and must be updated before changing the contract
  (docs/plan.md interfaces section).

## 12. Proof appendix

| assertion | evidence |
|---|---|
| Tool captures web/android/windows/linux into one manifest | README.md:1-5; CAPTURE map src/cli.js:23-27 |
| Node >= 22 required | package.json `"engines": {"node": ">=22"}` |
| Only dep is playwright-core 1.66.1 | package.json `"dependencies"` |
| MIT license, 2026 seven-lynx | LICENSE |
| Version 1.0.0, tag v1.0.0 with release assets | package.json `"version"`, `git tag -l`, `gh release view v1.0.0 --json assets` |
| run syntax + flags | src/cli.js:30-53 |
| recipe syntax + flags | src/cli.js:58-87 |
| Exit codes 0/1/2 | src/cli.js:4-8 (comment), :201 (`ok?0:1`), :209 (`return 2`) |
| Error codes target_unreachable/no_device/tool_failed | src/errors.js:18 |
| usage error object on exit 2 | src/manifest.js:36-44; quoted `node src\cli.js run --json` output |
| durationMs bounds 100..15000 | src/jobdoc.js:5-6 |
| web viewport default 1280x720 | src/backends/web.js:13 |
| web nav timeout 20000 ms | src/backends/web.js:14 |
| desktop record fps 8 | src/backends/windows.js:22; src/backends/linux.js:16 |
| android screenrecord cap 15 s | src/backends/android.js:13, 130 |
| recipe defaults (5000/3000 ms) | src/recipes.js:38, 70 |
| ci-smoke recipe output | quoted `node src\cli.js recipe ci-smoke ...` |
| article recipe output (fullPage, 390x844) | quoted `node src\cli.js recipe article ...` |
| app-demo recipe adds android with --device | quoted `node src\cli.js recipe app-demo --device ABC123 ...` |
| --help exits 0 and prints usage | quoted `node src\cli.js --help` |
| missing command exits 2 | quoted `node src\cli.js` -> EXIT=2 |
| unknown recipe exits 2 | quoted `node src\cli.js recipe nope ...` -> EXIT=2 |
| bad --duration exits 2 | quoted `node src\cli.js recipe ci-smoke --duration abc` -> EXIT=2 |
| storageState redacted to true | src/jobdoc.js:100-107 |
| artifact mime map png/webm/mp4 | src/artifact.js:11-15 |
| bundle pins adb 37.0.1-15733141 | scripts/bundle.mjs:21 |
| bundled versions recorded | vendor/versions.json (chromium-1260, 161.0.8219.4, adb 1.0.41) |
| MCP protocols and 3 tools | src/mcp-server.js:18, 23-96 |
| CI action inputs/outputs/defaults | action.yml |
| gitignore scope | .gitignore |
| every environment variable the tree reads is named in section 6, and no other | run `node --test test/user-guide-env.test.js`; its drift cases drop one name and plant one, so the row is a command and not a reading |
| clean-host check script | scripts/verify-bundle.ps1:1-12 |

Unverified items: live Windows and Linux desktop capture, live Android capture
(exact artifact outputs traced to source and tests, not re-run in this checkout); a
macOS capture backend (does not exist); the CI `version: latest` release-download
path (a published v1.0.0 release exists, but no workflow run has downloaded it);
live Linux X11/Wayland capture (marked unverified in the plan itself).
