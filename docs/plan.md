# ShotKit

User: a solo developer building apps and writing technical articles, plus an agent acting for them.
Problem: I need screenshots and short recordings of web pages, Android apps, and windows for articles and project docs. Doing each capture by hand through Playwright, adb, and native tools means remembering flags, finding binaries, and cleaning up files. I want one command an agent can call and trust.
Appetite: one focused week for the first slice; scope moves, the week does not.

## Non-goals
- No Windows/Linux desktop capture in the first slice - because Android + web prove the bundled toolchains and output contract first.
- No live streaming or hosted upload service - because capture belongs on local files and existing publishing/CI paths, with no accounts or stored secrets.
- No video editor, annotation, OCR, or visual diff suite - because raw capture is the job; other tools consume its artifacts.
- No custom capture engine - because Playwright, adb, and later OS capture tools already capture the screen, browser, and device.
- No interactive GUI in v1 - because agents and CI call the CLI; a GUI can wrap it later.
- No general RPA runner - because URL/device capture is the job; arbitrary scripted flows can arrive as a later job action.

## Data
- CaptureJob: id, target (web, android, windows, or linux), mode (screenshot or record), target options, and output directory.
- Artifact: path, kind, mime, bytes, sha256, width/height or durationMs, target, createdAt, and tool version.
- Manifest: schemaVersion, job, ok, artifacts, warnings, error, and bundled tool versions.
- Owner: the caller owns the output directory and all files in it.
- Retention: artifacts stay in the output directory until the caller deletes them.
- Deletion: deleting the output directory removes every artifact; there is no central database.

## Interfaces
### `shotkit run --job <job.json> --out <dir> [--json]`
- Frozen contract: `schema/jobdoc.schema.json` (the job file),
  `schema/job.schema.json` (one CaptureJob), and
  `schema/manifest.schema.json` (`manifest.json` and the `--json` stdout object),
  all `schemaVersion` 1. The job file holds exactly one CaptureJob or a
  multi-job document `{"schemaVersion":1,"jobs":[...]}`; a multi-job document
  runs its jobs in order into one directory with one manifest.
- Output streams: logs and progress always go to stderr; stdout is the one JSON
  object when `--json` is passed, otherwise a one-line human summary.
- req-1: When a valid web screenshot job includes `url`, the system MUST write a PNG and `manifest.json` in `<out>` within 30 seconds, with sha256, dimensions, target, and tool versions in the manifest.
- req-2: When a valid web record job includes `url` and `durationMs` at most 15000, the system MUST write a playable video and `manifest.json` within 45 seconds, with mime and durationMs within 2 seconds of the requested duration.
- req-3: When a valid Android screenshot job names a connected device, the system MUST write a PNG and `manifest.json` using bundled adb within 20 seconds, with the device serial in the manifest.
- req-4: When a valid Android record job names a connected device and `durationMs` at most 15000, the system MUST write a playable video and `manifest.json` within 35 seconds, with mime and duration within 2 seconds of the requested duration.
- req-5: When a target is unreachable, no device is connected, or a bundled tool exits non-zero, the system MUST exit 1 and write `{"ok":false,"error":{"code","message","target"}}` without claiming artifacts; command-line usage errors MUST exit 2.
- req-6: When `--json` is passed, stdout MUST contain only one JSON object parseable by `JSON.parse`, while logs and progress go to stderr.
- req-7: When a web job names an optional Playwright `storageState` file, the system MUST use that state for the capture and MUST NOT copy the state file into `<out>` or echo its contents in the manifest or stdout.
- req-8: When the release archive is unpacked on a clean Windows host with no global Playwright or adb on PATH, the system MUST run web and Android screenshot jobs using only its bundled tools.
- req-9: When a valid `windows` screenshot job names a visible top-level window by `window` title match or a monitor by `display` index (1-based, default primary), the system MUST write a PNG and `manifest.json` in `<out>` within 30 seconds using the Win32 API (user32/GDI: EnumWindows, EnumDisplayMonitors, PrintWindow with a screen BitBlt fallback), with sha256, probed width/height equal to the geometry the Windows API reports for that window or monitor, the matched title or monitor index, and the Windows OS build in the manifest.
- req-10: When a valid `windows` record job names a visible top-level window or a monitor and `durationMs` at most 15000, the system MUST write a playable WebM and `manifest.json` in `<out>` within 45 seconds, capturing frames with the same Win32 calls and encoding with the bundled ffmpeg, with sha256, probed width/height equal to the reported geometry, probed `durationMs` within 2 seconds of the requested duration, the matched title or monitor index, the Windows OS build, and the bundled ffmpeg version in the manifest.
- req-11: When a valid `linux` job runs on an X11 or Wayland session, the system MUST capture the named display (`display`, 1-based, default primary) or window (`window`, title substring) through the session's helpers behind the same job and manifest contract: screenshot jobs write a PNG and record jobs write a WebM with probed `durationMs` within 2 seconds of the requested duration, in `<out>` within 45 seconds, with sha256, probed dimensions, target `linux`, the session kind, and the tool names in the manifest. X11 uses xrandr or xdpyinfo, xdotool and xwininfo, ImageMagick import or scrot, and ffmpeg x11grab; Wayland uses wlr-randr or swaymsg for outputs, swaymsg or hyprctl for window geometry, grim or gnome-screenshot for stills, and wf-recorder with timeout for clips. A missing session, window, display, or required helper is a documented exit-1 error.
### `shotkit recipe <name> --url <url> [--device <serial>] [--duration <ms>]`
- Prints one `schemaVersion` 1 job document (the multi-job form) to stdout for a named preset: `article` (web desktop full-page still + mobile still), `app-demo` (web still + clip, plus Android still + clip with `--device`), or `ci-smoke` (web still + short clip). The document is validated by the same job rules as `run`; an unknown recipe or bad option is a usage error (exit 2).
### MCP wrapper and agent skill
- `src/mcp-server.js` (`shotkit-mcp`) speaks MCP over stdio and wraps only the CLI and manifest: `shotkit_run` spawns `shotkit run --json`, `shotkit_recipe` calls the recipe builder, and `shotkit_manifest` reads `manifest.json`. The agent skill ships at `skills/shotkit/SKILL.md`. Neither duplicates capture logic.
### CI action (`action.yml`)
- Composite action installs ShotKit from a release archive (`archive-url` or a `version` release asset matched to the runner OS), runs one capture via the same CLI (`job` or a `recipe` preset), and uploads the output directory with `actions/upload-artifact@v4`. Outputs: `root`, `out`, `manifest`. `examples/ci/shotkit-smoke.yml` shows a smoke-evidence workflow; no capture logic lives in the action.
- Errors: exit 1 shape `{"ok":false,"error":{"code":"target_unreachable"|"no_device"|"tool_failed","message":"...","target":"web"|"android"|"windows"|"linux"}}`; exit 2 for bad CLI usage. A desktop job whose window title matches nothing or whose display index is out of range is `target_unreachable`.

## Risks
| Risk | Assumption | Impact | Cheapest test | Timebox |
|---|---|---|---|---|
| Android recording is device-dependent | Bundled adb plus shell `screenrecord` works on a standard Android device or emulator | Android slice fails; need scrcpy or a device helper | Run bundled `adb exec-out screencap` and a 10s `screenrecord`, pull both, and play the video | 2 hours |
| Playwright Chromium fails from a clean unpack | Pinned Chromium starts from the archive with no system install and no admin rights | Clean-host promise fails; need bootstrap or a different bundle | Unpack in a clean temp folder with PATH stripped; capture a local HTML page and a 5s video | 2 hours |
| Logged-in pages block capture | A user-provided Playwright storage state is enough for target articles | Articles needing MFA or SSO still need manual steps or a scripted login | Capture a local session-gated page with a fixture storage state and verify no leak | 1 hour |
| Video formats differ by target | Playwright WebM and Android MP4 are acceptable playable artifacts | Downstream article/CI tools need conversion | Play both files and check duration and mime with a local player and probe | 1 hour |
| Bundle size or license blocks release | Playwright Chromium and platform-tools can be redistributed with notices; archive stays under a reasonable download | Cannot ship self-contained archive; must bootstrap or exclude a tool | Audit bundled licenses and measure the Windows archive size | 1 hour |
| Desktop capture differs later | The CLI contract carries to Windows and Linux desktop helpers | Linux compositor and Windows capture work needs new backends | Spike one Windows window and one Linux window capture after the first slice | 1 day |

## Done
- Acceptance: req-1 through req-10 pass; req-11 Linux helpers pass their fake-runner suite and await a live X11/Wayland host run; a demo job captures a public web page still + 5s clip and an Android still + 5s clip into one folder with valid manifests; each failure case returns the documented error.
- Definition of done: code merged; tests green; acceptance checks passed by hand once; README runs from an empty checkout; the clean-host bundle check passes.

## Verification
| Req | Test or command | Environment | Evidence |
|---|---|---|---|
| req-1 | `test/cli-web.test.js` web screenshot manifest | Windows host | test log, PNG, manifest.json |
| req-2 | `test/cli-web.test.js` web record length and mime | Windows host | test log, video, manifest.json |
| req-3 | `test/cli-android.test.js` android screenshot and serial | Windows host plus Android device | test log, PNG, manifest.json |
| req-4 | `test/cli-android.test.js` android record length and mime | Windows host plus Android device | test log, video, manifest.json |
| req-5 | `test/cli.test.js`, `test/cli-web.test.js`, `test/cli-android.test.js`, `test/cli-bundle.test.js` failure shapes and exit codes | local | test log |
| req-6 | `test/cli-bundle.test.js` stdout is one JSON object | local | test log |
| req-7 | `test/cli-web.test.js` storageState capture and redaction | local | test log |
| req-8 | `test/cli-bundle.test.js` clean-PATH captures and `scripts/verify-bundle.ps1` | clean Windows host or this checkout with PATH stripped | command log, PNG, manifest.json |
| req-9 | `test/cli-windows.test.js` window and display screenshots against the live desktop | Windows host with an interactive desktop session | test log, PNG, manifest.json |
| req-10 | `test/cli-windows.test.js` window and display recordings against the live desktop | Windows host with an interactive desktop session | test log, WebM, manifest.json |
| req-11 | `test/cli-linux.test.js` X11/Wayland helper planning, command construction, parsing, and error mapping with a fake runner | any host for the helper suite; live run on a Linux X11/Wayland host pending | test log (fake runner) |

## First slice
A Windows-hosted `shotkit run` that uses bundled Playwright Chromium and bundled adb to capture one web page screenshot and 5s video plus one Android screenshot and 5s video into one output folder with one JSON manifest, including the clean-PATH and failure paths.

## Roadmap
### Phase 1: Walking skeleton
- Freeze the CLI job schema, manifest schema, and failing tests.
- Bundle pinned Playwright Chromium and pass the web screenshot and recording checks.
- Bundle pinned adb and pass the Android screenshot and recording checks.
- Pass the clean-host bundle check, failure shapes, and JSON-only stdout checks.
- Demo web and Android stills and clips from one manifest; document the README.

### Phase 2: Desktop capture
- Add Windows window and display screenshot capture with real OS APIs.
- Add Windows short recording capture with the same manifest contract.
- Add Linux X11 and Wayland capture helpers behind the same job contract.

### Phase 3: Agent conveniences
- Add recipe presets for article screenshots, app demos, and CI smoke evidence.
- Add an MCP wrapper and agent skill over the stable CLI and manifest.
- Add a CI action that installs the archive and uploads capture artifacts.
