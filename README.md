# Stillreel

User: a solo developer building apps and writing technical articles, plus an agent acting for them. Problem: I need screenshots and short recordings of web pages, Android apps, and windows for articles and project docs. Doing each capture by hand through Playwright, adb, and native tools means remembering flags, finding binaries, and cleaning up files. I want one command an agent can call and trus

The plan is `docs/plan.md`. The record is `node rundown.mjs brief`, and every verb reads
the show in `.rundown/`, which is local to this clone and never committed.

## Badges

![progress](docs/badges/progress.svg)

`docs/platforms.json` is the entry; `docs/badges/` is rendered from it and never edited by hand.

```
node scripts/badges.mjs          # write every image the entry asks for
node scripts/badges.mjs --check  # exit 1 when one is stale, missing or orphaned
```
