# 0001 Local CLI with pinned bundled toolchains

## Status
Accepted

## Context
The capture tool is called by a person and by agents in local shells and CI. Those callers need
a stable, non-interactive interface and cannot depend on globally installed Playwright, adb, or
OS capture tools. The job and artifact contract is expensive to change once agents and CI build
on it.

## Decision
Make the local CLI plus JSON manifest the primary v1 interface. Ship one archive per host with
pinned Playwright Chromium and pinned adb for the first slice; add platform capture helpers to
the same archive later. Add an MCP wrapper or CI action only over this CLI and manifest.

## Consequences
The tool works offline after install and is deterministic for agents. Release archives are
larger, so licenses, clean-host startup, and bundle size become release checks. The CLI manifest
needs a schema version and compatibility tests from the first slice. A future server or GUI can
wrap the CLI without a second capture implementation.
