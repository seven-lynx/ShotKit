# Launch plan

The first-release announcement for ShotKit 1.0.0. This is a draft: the audience, the
channel and the date are the owner's call, and each is marked **owner to set** below.
Everything else is what the repository supports today.

## Audience

Solo developers who write articles or project docs and want the picture in the doc to be
the picture the code makes, and the agent and CI authors who call ShotKit on their
behalf (PLAN.md "User"). The secondary reader is an MCP client author who wants a
screenshot tool to call from an agent, and a maintainer who wants a capture step in a
pipeline.

**Owner to set:** the primary audience for this announcement, if it is narrower than the
two above (for example "the seven-lynx repos only" for the first wave).

## Channel

What the repository supports:

- The `seven-lynx/shotkit` repository README and its GitHub release page
  (`v1.0.0`), which is already published.
- The MCP skill listing at `skills/shotkit/SKILL.md`, which an agent loads by name.
- The issue tracker, whose templates are the support route (`SUPPORT.md`).

**Owner to set:** the announcement channel - a post on a named site or list, an entry in
a newsletter, or repository-only. Name the account or list that will carry it.

## Date

The release page is dated 2026-12-21 (`CHANGELOG.md`, `docs/releases/1.0.0.md`). The
announcement has no date yet.

**Owner to set:** the announcement date, and whether it waits for `1.0.1`. The download
page still serves 1.0.0 while the guide describes work after it (see
`CHANGELOG.md` `[Unreleased]`), so announcing before that cuts a release is announcing a
version the archive does not carry.

## Assets

What `docs/` carries and this plan can use:

- `docs/branding/logo.svg` - the lockup, transparent, for the announcement header.
- `docs/branding/social-card.png` - the social preview (1200x630).
- `docs/branding/icon-512.png` - the mark at 512 px, for an icon slot.
- `docs/branding/README.md` - the palette, clear space and do-not rules to follow.

Not in the tree, and named as owed:

- A screenshot of real output (`docs/screenshots/desktop.png` 1440x900 and
  `mobile.png` 390x844, from the `article` recipe). The README has no image today.
- A 20-second demo GIF of the `article` recipe, if the channel wants motion.

**Owner to set:** whether the announcement waits for the two screenshots, or goes out
with the social card alone.

## Success measure

Pick one measure and read it on a fixed day, because the project has no telemetry
(README "Privacy and telemetry"), and every count here is a public surface:

- Clicks or views on the release page, read from the GitHub release page after the
  announcement.
- Issues opened in the week after, which is the only signal of use the repository
  carries directly.
- MCP clients connected is not measurable from here; do not claim it.

**Owner to set:** the measure and the number that means it worked (for example "at
least 25 downloads in the first week").

## Rollback

Unpublish the release and point the README at the install-from-source steps:

1. On the release page, mark `v1.0.0` as a pre-release or delete the release, leaving the
   tag in place (`docs/operations.md` "Rollback and withdraw").
2. If the archive itself is wrong, withdraw `dist/shotkit-1.0.0-windows.zip` and
   `SHA256SUMS.txt` from the release so a download cannot verify a bad file.
3. Edit `README.md` "Install and requirements" to lead with the source install
   (`npm install`, `npm run bundle`) and remove the archive link.
4. Post a correction on the same channel that carried the announcement, and pin an issue
   that says what changed.

The rollback is the owner's action; a contributor cannot unpublish a release.
