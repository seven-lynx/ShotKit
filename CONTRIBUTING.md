# Contributing to ShotKit

Thanks for helping improve ShotKit. This project is a local-first CLI with no
runtime dependencies beyond `playwright-core`; please keep it that way unless a
change clearly needs a new dependency.

## Development setup

Requires Node.js 22 or newer. Windows is needed for the Windows desktop and
Android capture proofs; Linux helper tests use a fake runner on any host.

```powershell
git clone https://github.com/seven-lynx/shotkit.git
cd shotkit
npm install
npm run bundle   # pins Playwright Chromium and adb into vendor/ (downloads adb when no SDK is present)
npm test
```

An attached Android device or booted emulator is needed for the Android live
tests. To run the rest of the suite on a machine without a device, set
`SHOTKIT_SKIP_DEVICE_TESTS=1`; the device-only cases are then reported as
skipped rather than failing. Do not commit `vendor/`, `node_modules/`, `demo/`,
or `dist/`; they are ignored.

## Release checks

Before opening a release-related change, run the checks the CI workflow runs:

```powershell
npm run release
node scripts/notices.mjs --check
node scripts/verify-release.mjs
npm test
```

If you bump a bundled tool, update the pinned version and checksum in
`scripts/bundle.mjs`, regenerate `THIRD_PARTY_NOTICES.md` with
`node scripts/notices.mjs --write`, and include the changed notice in the same
change.

## Commits and pull requests

- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `chore:`, `test:`), with a
  lowercase imperative subject and no trailing period.
- Keep one concern per commit and land the test with the behaviour it proves.
- Update README or docs when a user-visible command, flag, error, or output
  changes.
- Fill in the pull request template: what changed, why, how it was verified,
  what a user sees, docs touched, and any open ruling.
- Never paste credentials, cookies, or `storageState` file contents into an
  issue, commit, or manifest fixture.
- Report security issues through the private route in [SECURITY.md](SECURITY.md),
  not a public pull request or issue.

## Code style

The project uses ES modules, Node's built-in test runner, and no formatter or
linter dependency. Match the surrounding style: small modules, explicit errors,
and tests that fail without the change. The schema files under `schema/` are a
frozen contract for `schemaVersion` 1; a change there needs a version decision
first.
