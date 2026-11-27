# MVP scope (0.1): status

The MVP must prove the whole concept end to end, on two very different documents.

| # | MVP requirement | How it is met | Status |
|---|---|---|---|
| 1 | A portable document package can be created | Directory and `.galley` ZIP forms, `galley init`, `pack`, `unpack`; deterministic archives | ✅ tested (`test/zip.test.ts`) |
| 2 | Structure understandable without proprietary software | Plain JSON + JSON Schema + DTCG tokens; `galley inspect` | ✅ |
| 3 | An AI agent can modify semantic fields | Semantic ops → JSON Patch, transactions, locks, data mode, MCP server | ✅ tested (`ops`, `mcp` tests, incl. stdio) |
| 4 | The document can be validated | 60+ stable diagnostic and error codes: structure, schema, bindings, overflow, glyphs, bleed, ppi, safe area, a11y, locales, export conformance | ✅ tested |
| 5 | A visual preview can be generated | SVG per page with glyph outlines; poppler rasterises the PDFs in dev/CI | ✅ (PNG export itself: not yet) |
| 6 | A vector-preserving PDF can be exported | Own PDF writer: subset CID fonts + ToUnicode, vector paths, images, TrimBox/BleedBox, crop marks | ✅ tested, incl. independent `pdftotext`/`pdfinfo` checks |
| 7 | Reproducible on another machine with the same pinned environment | Deterministic writer; golden hashes in `fixtures/pdf-hashes.json` with recorded environment; CI workflow | ✅ CI: identical bytes on macOS ARM64 and Ubuntu x64 (official Node 24.22.3); Alpine (system zlib) has its own golden entry |
| 8 | Meaningful change tracking in Git | Canonical JSON formatting, stable ids, `galley diff` semantic diff, `.gitattributes` textconv for `.galley` | ✅ tested |

## Reference documents

1. **Funeral announcement (klepsydra)**: `examples/funeral-announcement`. A5 landscape,
   3 mm bleed, fixed layout, ellipse-clipped photo, conditional symbol component (cross/candle/none),
   Polish grammar (gender agreement, CLDR plurals, genitive month names, one-letter-word line-break rule),
   CMYK black via tokens, silver theme, shrink-to-fit name.
2. **Multipage invoice**: `examples/invoice`. A4, paginated flow, table with repeating
   header and never-split rows, running head from page 2, page x/y, totals block kept together,
   English and Polish locales with locale-correct money/date formatting.

## Assumptions the invoice exposed (and how 0.1 handles them)

| Assumption that only holds for fixed designs | Consequence | 0.1 answer |
|---|---|---|
| One source page = one output page | Invoices need N pages from data | Page sequences with `flow`; `$page.count` resolved after pagination |
| Every element has fixed coordinates | Table height depends on data | Flow blocks laid out top-to-bottom; `box` for fixed-size groups in the flow |
| Text boxes have fixed height | Notes/descriptions vary | Flow text with auto height, line-level page splitting, widow/orphan control |
| Chrome is designed once | Headers/footers differ on the first page | `visible: "{{ !$page.isFirst }}"` on page children |
| Arithmetic belongs to the template | Rounding/tax rules are legal logic | Totals come from the issuing app; the template only formats them (the `sum` filter exists for display only) |
| Template text is in one language | Labels must be translatable | `locales/*.json` + `$t`; missing locale/string is an error |

## Explicitly out of scope for 0.1

Visual editor, raster export, PDF/X/PDF/A, ICC colour management, rich text spans, auto-layout,
transforms/rotation, gradients, complex-script shaping, registry, REST API, collaboration.

## Validation status

- Unit/integration tests: run locally on Node 24 (ARM64, Alpine/musl): 49 tests, all passing.
- Package tests: `galley test` on both examples, all passing.
- CI: GitHub Actions on Ubuntu, macOS and Windows (see the latest run).
