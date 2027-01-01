# ShotKit plan

The product brief: who it is for, what problem it solves, what it will not do, and the
promises a test or a run pins. The execution history is the rundown log in `.rundown/`;
this page is the contract that log is written against.

User: a solo developer who writes articles or project docs and wants the picture in the
doc to be the picture the code makes, calling ShotKit from their own script, an agent, or
CI on their behalf.

Problem: a developer who wants a still or a clip of a web page, an Android screen, or a
desktop puts up with four different tools, three sets of install steps, and a silent
failure that leaves an empty folder. Would they change what they do? Yes, if one command
on one machine yields files they can trust and a manifest that says why a run failed.

Appetite: three days of one person's time for the first slice, ten for the 1.0 shape.
This is proposed from the repo history (the walking skeleton closed its gate on
2026-12-20, one day after the first commit, and 1.0.0 shipped 2026-12-21), and marked
proposed, owner to confirm: the owner sets the number, and scope moves to fit it, not the
other way round.

## Non-goals

- No live streaming or hosted upload - the caller owns the output directory, and a
  server would carry the retention and privacy the local-only promise avoids.
- No editor, annotation, OCR or diff - ShotKit captures; it does not decide what the
  picture means, and that judgment belongs to the article author.
- No custom capture engine - the bundled Playwright Chromium, adb and session helpers
  are the platform's own tools, pinned so a run is reproducible.
- No GUI in v1 - the users are a script, an agent and CI, and a window is one more
  surface to keep in step with the CLI.
- No general RPA runner - it clicks and navigates only as far as a screenshot recipe
  needs, because a workflow engine is a different product with a different test.

## Data

- Job document (authored by the caller, read once per run): `target`, `mode`,
  `output` path, optional viewport, duration, device serial and steps.
- Output directory (owned by the caller): the artifact files, and one `manifest.json`
  per run holding `schemaVersion`, `ok`, `createdAt`, `tool`, `toolVersion`, `artifacts`
  (each with `path`, `sha256`, `kind`, `bytes`), `window` or `display` where the backend
  has one, `encoders`, and `error` on a failure.
- There is no central database and no account: retention is however long the caller
  keeps the directory, and deletion is deleting it. Authored vs derived: the job is
  authored, the artifacts and manifest are derived and can be regenerated.

## Interfaces

- req-1: a web run MUST exit 0 with a manifest whose `ok` is true and whose artifact
  files exist on disk at the paths it names.
- req-2: a run that cannot reach its target MUST exit 1 with
  `{"ok":false,"error":{"code","message","target"}}`, `code` being one of
  `target_unreachable`, `no_device`, `tool_failed`, and MUST claim no artifacts.
- req-3: an Android `screenshot` or `record` run MUST capture through the bundled adb
  and write a manifest in the same shape as a web run.
- req-4: an Android `record` MUST reject a clip shorter than the device's minimum
  record time with a stated warning in the error, not return a clip the device cut.
- req-5: a run MUST record `schemaVersion`, `tool`, `toolVersion` and each artifact's
  `sha256`, so a caller can verify the bytes it received.
- req-6: `--json` MUST print exactly one JSON object on stdout, with every log line on
  stderr, so a pipeline can parse the run without filtering.
- req-7: a web run MUST apply an optional `storageState` and MUST never copy that file
  or its contents into the output or the manifest.
- req-8: a platform whose tool or device is missing MUST fail with the documented error
  object and no stack trace, rather than exit 0 with an empty directory.
- req-9: a Windows desktop `screenshot` MUST capture the named window or monitor and
  write it as a PNG beside the manifest.
- req-10: a Windows desktop `record` MUST write a playable WebM and report the capture
  duration it used.
- req-11: a Linux X11 or Wayland capture MUST use the session's own helpers for a still
  and a clip, and MUST fail with the documented error when a helper is missing - no
  download at run time.
- Exit code 0 MUST mean the files are on disk, so a script can gate on it alone.

## Risks

| Risk | Assumption | Impact if wrong | Cheapest test | Timebox |
|---|---|---|---|---|
| R-1 | A bundled Chromium runs on the caller's host with no system browser | Every web run fails and the install is worthless | `verify-release.mjs` first run on a stripped PATH | 2 hours, first slice |
| R-2 | A real Android device is attached where the suite runs | req-3, req-4, req-7 are only ever skipped, never proved | `node --test test/cli-android.test.js` with the skip switch unset | one device run, first slice |
| R-3 | A Linux session has the X11/Wayland helpers and a live one behaves like the helper suite | req-11 stays unverified on the platform the docs name | one X11 and one Wayland capture on a real session | one operator run, after 1.0 |

## Done

Acceptance checks, per story: the scenario runs and its `Verify:` command passes on a
tree a clone can build. Definition of done, every story: the suite is green, the change
is recorded as a step with a Verify that fails without it, the guide and CHANGELOG say
what a user sees, and no temp directory or artifact is left behind by the test run.

## Verification

| Requirement | Test or command | Environment | Evidence |
|---|---|---|---|
| req-1 | `node --test test/cli-web.test.js` | Windows 11, Node 24, bundled Chromium | pass on 2026-12-31 |
| req-2 | `node --test test/cli-web.test.js` | Windows 11, Node 24, bundled Chromium | pass on 2026-12-31 |
| req-3 | `node --test test/cli-android.test.js` with `SHOTKIT_SKIP_DEVICE_TESTS` unset | Android phone over adb | last device run 2026-12-31T18-19-21Z; skipped on CI |
| req-4 | `node --test test/android-record-guard.test.js test/cli-android.test.js` | Windows 11; a phone for the live case | guard pass on 2026-12-31; live case skipped without a phone |
| req-5 | `node --test test/cli-web.test.js test/cli-bundle.test.js` | Windows 11, Node 24, bundled toolchains | pass on 2026-12-31 |
| req-6 | `node --test test/cli-bundle.test.js` | Windows 11, Node 24, bundled toolchains | pass on 2026-12-31 |
| req-7 | `node --test test/cli-web.test.js` | Windows 11, Node 24, bundled Chromium | pass on 2026-12-31 |
| req-8 | `node --test test/cli-bundle.test.js` | Windows 11; Android phone for the live case | pass on 2026-12-31 |
| req-9 | `node --test test/cli-windows.test.js` | Windows 11 interactive desktop session | pass on 2026-12-31 |
| req-10 | `node --test test/cli-windows.test.js` | Windows 11 interactive desktop session | pass on 2026-12-31 |
| req-11 | one X11 and one Wayland capture, quoted from the operator host | a live Linux session | manual run pending, owner-only |

## First slice

One `shotkit run` on Windows: a job document names a web URL, the bundled Chromium
captures a PNG, and the run writes `manifest.json` with `ok`, the artifact, its
`sha256` and the tool version. Demoable on day one, and it puts the worst risk (the
bundled browser on a stripped host) against the first test.
