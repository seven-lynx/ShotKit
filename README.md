# ShotKit

[![progress](docs/badges/progress.svg)](docs/plan.md)

ShotKit is a local-first screenshot and short-recording CLI for people, agents, and CI. It aims to capture web pages, Android devices, and later Windows and Linux desktop windows through one non-interactive job contract and return one JSON manifest.

> Status: early development. This repository currently holds the plan, scaffolding, and first tests; the capture implementation is landing through the walking-skeleton segment described in [docs/plan.md](docs/plan.md).

## Why ShotKit

Capturing product screenshots and demo clips usually means remembering several tools, flags, and device steps across Playwright, adb, and native capture utilities. ShotKit bundles the tools it needs and makes failures explicit, so an agent can run one command and trust the resulting files.

## Target first slice

- Windows host
- Bundled Playwright Chromium for web screenshots and short recordings
- Bundled adb for Android screenshots and short recordings
- One output folder with one `manifest.json`
- Optional Playwright `storageState` support without leaking the state file

## Planned CLI

```powershell
shotkit run --job job.json --out out\capture --json
```

`docs/plan.md` is the plan for the first slice, data and interface contract, risks, and roadmap. [docs/adr/0001-local-cli-and-bundled-toolchains.md](docs/adr/0001-local-cli-and-bundled-toolchains.md) records the CLI and bundled-toolchain decision.

## Development

Requires Node.js 22 or newer.

```powershell
npm install
npm run bundle   # pins Playwright Chromium into vendor/ (adb is bundled the same way)
npm test
node rundown.mjs brief
```

The generated `rundown.mjs`, `.cmd`, and `.ps1` wrappers call the local rundown tool; `.rundown/` is clone-local and never committed. Update the plan with `docs/plan.md` before changing the contract.

## License

MIT. See [LICENSE](LICENSE).
