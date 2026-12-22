# Security policy

## Supported versions

| Version | Supported |
| --- | --- |
| 1.0.x | Yes |

Older or unreleased builds are not supported once a newer 1.0.x release exists.

## Reporting a vulnerability

Do not open a public issue for a security problem. Report it privately through
GitHub Security Advisories:

https://github.com/seven-lynx/shotkit/security/advisories/new

Include the ShotKit version, operating system and Node.js version, the job JSON
or command that reproduces the issue, and what you observed. Remove any
credentials, cookies, or `storageState` contents from files you attach; a
redacted job document and the manifest error are usually enough.

You can expect an acknowledgement within five business days and a status update
within ten business days. We aim to ship a fix or documented mitigation within
90 days of a confirmed report, and we will credit reporters who want credit once
a fix is published.

## Scope

ShotKit runs locally and has no hosted service or accounts. Reports about the
CLI, bundled toolchain layout, `storageState` handling, the MCP wrapper, the CI
scripts, or the composite action are in scope. Third-party vulnerabilities in
Playwright Chromium, FFmpeg, or Android platform-tools should also be reported
upstream; we will track the pinned version update in ShotKit.
