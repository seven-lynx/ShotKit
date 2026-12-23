# ShotKit Brand Guidelines

**Concept**: A rounded rectangular camera viewfinder frame and top prism housing in Viewfinder Paper (`#F8FAFC`) on Deep Slate Ink (`#0F172A`), framing a concentric Electric Shutter Cyan (`#22D3EE`) lens ring around a luminous Capture Core Amber (`#FBBF24`) center dot and a top-right `#22D3EE` recording tally indicator.

## What Changed From Legacy Art (Canonical Promotion & Lockup Separation)

1. **Separated `mark.svg` (`512x512`) from `logo.svg` (`680x160` horizontal lockup)**: Previously, `docs/branding/logo.svg` held the `256x256` icon mark alone while `mark.svg`, `mark-mono.svg`, `icon-512.png`, and `social-card.png` were absent from `docs/branding/`. The existing viewfinder + shutter mark is now promoted to the fleet-standard `512x512` `mark.svg` (`<rect x="24" y="24" width="464" height="464" rx="108" fill="#0F172A"/>`, transparent outside the tile), while `logo.svg` provides the canonical horizontal mark + `ShotKit` wordmark lockup.
2. **Added `mark-mono.svg` (`currentColor`)**: Translates the viewfinder outline, top prism, shutter ring, center dot, and tally dot into a single-ink `currentColor` vector mark for stamps, CLI documentation headers, and light/dark theme overrides.
3. **Added `icon-512.png` (`512x512`) and `social-card.png` (`1200x630`)**: Completes the 7-file canonical core set under `docs/branding/`.

## Palette

Anchored in `docs/branding/README.md`:

| Token | Hex | Role | Contrast / Notes |
| --- | --- | --- | --- |
| `ink` | `#0F172A` | Deep Slate Ink — icon tile background, wordmark on light surfaces | 17.4:1 against `#F8FAFC` (WCAG AAA) |
| `paper` | `#F8FAFC` | Viewfinder Paper — camera viewfinder outline, top prism, wordmark on dark surfaces | 17.4:1 against `#0F172A` (WCAG AAA) |
| `cyan` | `#22D3EE` | Electric Shutter Cyan — concentric lens ring, top-right tally dot, dark-surface accents | 10.6:1 against `#0F172A` (WCAG AAA) |
| `cyan-deep` | `#0E7490` | Deep Shutter Cyan — accessible cyan accent for light `#F8FAFC` / `#FFFFFF` surfaces | 5.1:1 against `#F8FAFC` (WCAG AA) |
| `amber` | `#FBBF24` | Capture Core Amber — central shutter highlight dot and warning states | 11.4:1 against `#0F172A` (WCAG AAA) |
| `slate` | `#334155` | Muted Slate — secondary text, lockup subtitle on light surfaces, and diagram rules | 9.9:1 against `#F8FAFC` (WCAG AAA) |
| `slate-light` | `#94A3B8` | Light Telemetry Slate — secondary captions on `#0F172A` dark surfaces | 6.8:1 against `#0F172A` (WCAG AA) |

## Typography

- **Wordmark**: `Inter SemiBold` / `Inter Bold` or `Segoe UI Semibold` (system-first geometric sans), set in CamelCase (`ShotKit`, `-0.02em` tracking) with `Shot` in `#0F172A` (`#F8FAFC` on dark) and `Kit` accented in `#0E7490` on light surfaces or `#22D3EE` on dark surfaces.
- **Manifest & CLI Commands**: `Cascadia Mono` / `Consolas` / `JetBrains Mono` for `--job`, `--json`, `manifest.json` keys, and SHA-256 artifact digests.

## Clear Space & Sizing

- Maintain clear space around the icon tile of at least `1/8` of the mark's width (`64px` on the `512px` master canvas).
- Use `favicon.svg` at `16px-24px` (where the top-right tally dot is omitted so the viewfinder frame, cyan ring, and amber core read cleanly at `16x16`).
- Use `mark.svg` from `24px` to `512px`.

## Do / Don't

- **Do** keep the Electric Shutter Cyan (`#22D3EE`) ring and Capture Core Amber (`#FBBF24`) center dot paired together in full-color contexts.
- **Do** use `mark-mono.svg` (`currentColor`) for single-ink badges, watermark overlays, and monochrome documentation headers.
- **Don't** replace the camera viewfinder and concentric shutter with a darkroom contact sheet (`Calotype`), an upright editing spindle (`ClipSpindle`), or an optical heliostat bench (`seven-lynx-dot-com`).
- **Don't** place the bare viewfinder lines over busy screenshots without the `#0F172A` Ink tile plate behind them.

## Canonical Assets

- [`mark.svg`](mark.svg) — Primary vector mark (`512x512` viewBox, transparent outside tile)
- [`mark-mono.svg`](mark-mono.svg) — Single-ink (`currentColor`) vector mark
- [`logo.svg`](logo.svg) — Horizontal mark + wordmark lockup (`680x160` viewBox)
- [`favicon.svg`](favicon.svg) — Small-size `32x32` icon optimized for `16px` legibility
- [`icon-512.png`](icon-512.png) — `512x512` PNG product icon
- [`social-card.png`](social-card.png) - `1200x630` PNG link preview card (`social-card.svg` source)

## Legacy notes

The previous `docs/branding/README.md` described `docs/branding/logo.svg` as the master 256x256 viewfinder mark and `docs/branding/favicon.svg` as a compact 32x32 variant of the same mark. That 256x256 mark is now promoted to `docs/branding/mark.svg` (512x512 canvas, transparent outside the tile), while `docs/branding/logo.svg` is the horizontal mark + wordmark lockup.

Previous note on generated raster assets:

- `assets/icon/shotkit.png` - rendered 512x512 app icon.
- `assets/icon/shotkit.ico` - multi-size Windows icon (16, 32, 48, 64, 128, 256).

Both raster outputs are generated from `docs/branding/mark.svg` by:

```powershell
node scripts/brand.mjs
```

The generator uses the bundled Chromium renderer and writes PNG payloads into the ICO container, so the icon ships with transparent corners and crisp edges at every size. Do not hand-edit the `.png` or `.ico` files; change the SVG and rerun the script.
