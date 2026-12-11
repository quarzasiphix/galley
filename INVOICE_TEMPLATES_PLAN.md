# Invoice templates plan (Galley side of the KsięgaI invoice pilot)
Created: 2026-12-11
Last modified: 2026-12-11

Status (2026-12-11): **G1–G7 and G9 built on branch `docs/invoice-templates` (0.2.0), unpushed; G8 browser smoke not done; `pnpm test` not run.** G4 rich spans were replaced by table column `detail` lines. Earlier status: planned. The consumer side (renderer selection, presentation model, storage, rollout) is in
KsięgaI `docs/plans/galley-invoice-templates/`. This file lists only what Galley itself must provide. Galley stays
independent: no KsięgaI types, no accounting rules, no company data in this repo.

## Goal

A reusable, classic invoice template (`invoice.elegant`, version 1: black and gold, serif typography, logo
letterhead) that renders real-world invoices correctly in a browser and in the Android WebView, with pinned,
reproducible output. First consumer: KsięgaI, first company: a funeral home. The template must also suit law firms,
premium services and construction businesses.

## Evidence (2026-12-11, `a344ca9`)

- `node bin/galley.mjs test examples/invoice` → 4/4 passed on the phone.
- Node-only code in the core: `node:zlib` (`pkg/zip.ts`, `image/png.ts`, `render/pdf/writer.ts`), `node:crypto`
  (`util/hash.ts`, `render/pdf/writer.ts`), `Buffer` (`render/pdf/pdf.ts`, `render/svg.ts`, `text/fonts.ts`,
  `agent/inspect.ts`, `image/png.ts`, `pkg/zip.ts`). The browser cannot run it.
- `pako` is already in `pnpm-lock.yaml` through fontkit's dependency tree. fontkit 2.0.4 ships
  `dist/browser-module.mjs`.
- `package.json` is private, `exports` → `src/index.ts`, no build output.
- Flow layout (`src/layout/layout.ts:500-601`): `box` uses its declared height; `table` rows are measured and never
  split (`table.row-too-tall`); one style per table body; columns have no `visible`.

## Work items (in order)

| # | Item | Why the invoice needs it | Notes |
|---|---|---|---|
| G1 | Portable core (DOCUMENT_STUDIO_PLAN Phase 0 step 1) | KsięgaI renders every invoice in the browser | `Uint8Array` helpers, pinned `pako`, sync SHA-256, entries `galley` / `galley/node`, architecture test: no `node:` in core. One golden hash per fixture on every platform |
| G2 | Build + tarball (Phase 0 step 2) | KsięgaI vendors a pinned file | `dist/*.js` + `.d.ts`, `pnpm pack` → `galley-0.2.0.tgz`, attached to a GitHub release with its SHA-512 |
| G3 | `box.height: "auto"` | long party names and addresses, letterhead, payment block | height = max bottom of children after text measurement; `text` children get `height: "auto"` too; kept together; error if taller than the flow area |
| G4 | Minimal rich text `content: string \| Inline[]` | item name (bold) + description (small, muted) in one cell | Phase 0 step 4, restricted first to `bold`, `italic`, `color`, `size`; table cells accept `Inline[]` |
| G5 | Table row splitting by lines | a very long funeral package description | `table.splitRows: true`: a row taller than the remaining space splits between lines; "(cd.)" via `$t`; header repeats |
| G6 | `keepWithNext` on flow blocks | subject heading must not end a page alone; totals with the VAT summary | small precursor of the Phase 0 step 3 paginator |
| G7 | Column `visible` (boolean or expression) | VAT columns hidden for a VAT-exempt seller | widths re-flow over visible columns |
| G8 | Browser smoke test in CI | proves G1 | headless browser renders `examples/invoice-elegant` once per run |
| G9 | `examples/invoice-elegant` | the template itself | fictional data; fonts per owner decision (OFL, full Polish coverage); settings as tokens/theme; tests below |

Not needed for v1: rich editors, PDF/X, raster export, HarfBuzz, a `words` filter (KsięgaI passes amount in words),
QR generation (KsięgaI passes the KSeF QR as PNG).

## Template contract

- `schema.json` mirrors KsięgaI's `InvoicePresentation` v1 without naming KsięgaI: money fields are pre-formatted
  strings (`x-galley.kind: "money"`) with a parallel integer `minor` field for tests only.
- Template lint (a test over the package): no `sum`, arithmetic, `round`, `number` or `money` filter on money fields;
  no literal company data in `document.json`; every field listed as mandatory in the KsięgaI spec
  (`05-elegant-template.md` §4) is bound to a visible node.
- Settings that cannot hide mandatory content: accent colour, typography preset, logo on/off, tagline, letterhead and
  footer contact lines, plain footer text.
- Published versions are immutable: `invoice.elegant@1.0.0` never changes bytes; a visual change is `1.1.0` or `2.0.0`
  and the consumer opts in.

## Fixtures and acceptance (Phase B)

Fixtures (all fictional): standard VAT; funeral package with a 1 500-character description; flowers only (8 %);
itemised funeral (25 lines, 8 % + 23 %); mixed rates incl. `zw`/`np`/0 %; VAT-exempt seller; correction before/after;
partially paid; 120-character party names; no optional contact data; full Polish character set; EUR with exchange
rate; 300 lines; broken/oversized logo (consumer drops it, template must render without one).

Accepted when: `pnpm check` green on CI (Linux, macOS, Windows) and the phone; one golden PDF hash per fixture,
identical on all platforms; zero `error` diagnostics; `pdftotext` contains every mandatory field and every money
string exactly; `pdffonts` shows embedded subset fonts; browser smoke test green; colour and grayscale print proofs
approved by the owner against the client's reference image.

## Open questions

- SDK distribution (vendored tarball recommended; see DOCUMENT_STUDIO_PLAN).
- Typeface pair (OFL, Polish coverage, tabular figures preferred).
- The client's reference image (needed for the visual proof; not yet in the repo, and only a fictionalised version
  may be committed).
