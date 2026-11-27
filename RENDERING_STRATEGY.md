# Rendering strategy

## Goals, in priority order

1. **Correct**: what validation accepts is what prints.
2. **Deterministic**: same package + same pinned engine produces byte-identical output.
3. **Vector-preserving**: text stays text (embedded subset fonts, extractable via ToUnicode);
   shapes stay paths; images are embedded once at full resolution.
4. **Portable**: pure JS + one pure-JS dependency, with no system fonts, no browser and no native code.

## Coordinate system and units

The internal unit is the PostScript point (1/72 in). Source units (mm, cm, in, CSS px at 96 dpi,
pt) are converted once, during layout. The scene origin is the **trim box top-left**, with y pointing down. Bleed
lies at negative coordinates. Paper presets come from ISO 216 / ANSI in millimetres.

## Text

- **Fonts** come only from the package (`document.fonts` → `manifest.assets`). A missing
  family is a validation error (`font.missing`), and so is a missing glyph (`font.missing-glyph`, with the
  code point named). The engine never draws `.notdef` boxes silently.
- **Fallback**: `fontFamily` may be a list. Each code point uses the first face that covers it.
- **Shaping**: fontkit OpenType layout (kerning, ligatures, mark positioning) for
  Latin/Greek/Cyrillic. **Known gap:** complex scripts (Arabic, Indic, Thai) and bidi need
  HarfBuzz and UAX #9. The plan is harfbuzzjs (WASM) behind the existing `Shaper` interface.
- **Line breaking**: greedy, at spaces and after hyphens/dashes/slashes, with an emergency
  break inside overlong words (reported as `text.word-broken`). NBSP is respected.
  Locale rules: for pl/cs/sk, one-letter words are bound to the next word. Planned: UAX #14,
  hyphenation dictionaries (Liang/hyphen patterns, packaged per locale), optional Knuth–Plass.
- **Fitting**: `fit: shrink` binary-searches the largest size (0.1 pt steps) down to
  `minFontSize` that satisfies height and `maxLines`. If nothing fits, `text.overflow` is an error.
- **Vertical metrics**: line box = `fontSize × lineHeight`. The baseline is centred using hhea
  ascent/descent. This is consistent between the SVG and PDF backends because both consume the same scene.

## Images

PNG (all colour types, 8/16-bit, non-interlaced; alpha → PDF SMask) and JPEG (passthrough as
DCTDecode, never re-encoded; Gray/RGB/CMYK, with Adobe-inverted CMYK handled). `fit`:
cover/contain/fill; clip to rect or ellipse. **Effective resolution** = pixels ÷ placed
inches; print profiles require `minImagePpi` (default 300). Below half the minimum is an error.

## PDF output (implemented in 0.1)

- PDF 1.7, one content stream per page, Flate compression (zlib level 9).
- Fonts: TrueType outlines subset as `CIDFontType2` + `Identity-H`, CIDs = subset glyph ids,
  `/W` widths, ToUnicode CMap (copy/paste and search work, which poppler verifies in the tests).
- Colour: DeviceRGB for sRGB values, DeviceCMYK for `cmyk()`/token CMYK. Opacity via ExtGState.
- Page boxes: `MediaBox` ⊇ `BleedBox` ⊇ `TrimBox`. With `intent: print`, the bleed is included;
  `cropMarks` adds marks in the registration colour (`Separation /All`) outside the bleed.
- Determinism: no timestamps; `/ID` = hash of the body; stable object order; numbers rounded
  to 0.001 pt; subset tags derived from font hash + glyph set.

## What "print-ready" means here, and what it does not

| Requirement for professional print | 0.1 status |
|---|---|
| Correct trim size, bleed, TrimBox/BleedBox | ✅ implemented, tested with `pdfinfo` |
| Crop marks | ✅ |
| All fonts embedded (subset) | ✅ |
| Vector text and shapes | ✅ |
| Image resolution check | ✅ |
| Content inside safe area / not clipped at trim | ✅ validation |
| CMYK device values passed through untouched | ✅ |
| **ICC-based colour management** (RGB→CMYK conversion with a press profile) | ❌ RGB stays RGB |
| **OutputIntent + PDF/X-4 or PDF/X-1a conformance** | ❌ not implemented, export refuses if requested |
| Overprint control, spot colours (Pantone), rich black rules | ❌ |
| Total ink coverage (TAC) checks | ❌ |
| Transparency flattening (PDF/X-1a) | ❌ |
| Preflight by an independent validator (veraPDF, callas pdfToolbox, Acrobat Preflight) | ❌ not run |

Conclusion: today's print export is **suitable for a print shop that accepts PDF 1.7 with
CMYK/RGB content and does its own colour conversion** (most digital printers). It is **not**
a PDF/X file and must not be described as one. The validator reports
`export.conformance-unsupported` and `exportPdf` throws if a profile requests PDF/X or PDF/A.

### Path to PDF/X-4 (planned, see ROADMAP)

1. Embed an OutputIntent with an ICC profile (e.g. FOGRA39/PSO Coated v3), packaged as an asset with a licence.
2. Write XMP metadata (`pdfxid:GTS_PDFXVersion`, document id/instance id, dates from `SOURCE_DATE_EPOCH`).
3. Emit ICC-based colour spaces for RGB content, or convert to CMYK with a CMM (littleCMS via WASM).
4. Use only PDF/X-4-allowed features. Add `Trapped` key.
5. Verify in CI with veraPDF (PDF/A, PDF/UA) and a PDF/X preflight. Do not claim the level before it passes.

## SVG preview

The same scene, with text as glyph outlines from the embedded fonts (`<use>` of glyph paths),
so previews need no installed fonts and match PDF geometry. CMYK is converted naively for
display (not colour managed), and `data-node` attributes map elements back to model ids.

## Raster and visual regression

- **Now**: structural regression through **scene digests** (per-page geometry hash, rounded to
  0.01 pt), stored as package test snapshots. This catches every layout change, needs no
  rasteriser, and is stable across machines that share the engine pin.
- **Now (CI and dev machines)**: poppler (`pdftoppm`) as an independent reference rasteriser and
  `pdftotext`/`pdfinfo` as independent parsers in tests.
- **Planned**: resvg (WASM) for PNG/JPEG export from the SVG, plus pixel diffs with a perceptual
  threshold. Pixel output is pinned to the resvg version.

## Reproducibility contract

Byte-identical PDFs are guaranteed only for the same: engine version, fontkit version, zlib
build and package bytes. Verified in CI: macOS (ARM64) and Ubuntu (x64) with official Node
24.22.3 produce identical bytes. Alpine's Node links system zlib, so its Flate streams (and hence
the bytes) differ, although the uncompressed content is the same. `fixtures/pdf-hashes.json`
therefore keys golden hashes by zlib build, and CI fails when outputs change or an entry is missing. `manifest.engine` pins the engine a document was approved with.
Producing a portable "render environment lock" (container digest or WASM bundle hash) is on the roadmap.
