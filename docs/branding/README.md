# ShotKit branding

Sources and usage notes for the ShotKit icon and brand marks.

## Sources

- `docs/branding/logo.svg` - master mark, 256x256 viewBox, safe at any size.
- `docs/branding/favicon.svg` - compact 32x32 favicon variant of the same mark.
- `assets/icon/shotkit.png` - rendered 512x512 app icon.
- `assets/icon/shotkit.ico` - multi-size Windows icon (16, 32, 48, 64, 128, 256).

Both raster outputs are generated from `docs/branding/logo.svg` by:

```powershell
node scripts/brand.mjs
```

The generator uses the bundled Chromium renderer and writes PNG payloads into
the ICO container, so the icon ships with transparent corners and crisp edges at
every size. Do not hand-edit the `.png` or `.ico` files; change the SVG and rerun
the script.

## Palette

| Token | Hex | Use |
| --- | --- | --- |
| Ink | `#0F172A` | Icon tile background, wordmark on light surfaces |
| Paper | `#F8FAFC` | Viewfinder outline, wordmark on dark surfaces |
| Cyan | `#22D3EE` | Shutter ring, links, accents |
| Amber | `#FBBF24` | Shutter center highlight, warnings |
| Slate | `#334155` | Secondary text and diagram strokes |

## Wordmark and usage

- The wordmark is the name `ShotKit` set in a bold geometric sans (Inter SemiBold
  or Segoe UI Semibold for local docs), in Ink on light backgrounds or Paper on
  Ink. Keep a mix of upper and lower case; do not add spaces.
- Keep clear space around the icon of at least one quarter of its size.
- Use the Cyan ring and Amber center together; do not recolor the tile or place
  the mark on a busy photo without a Paper or Ink plate behind it.
- Minimum sizes: 16px favicon uses `favicon.svg` or the 16px ICO entry; the full
  mark should not be used below 24px in print.
