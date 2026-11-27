# Roadmap

Principle: every phase ships something usable on its own, and the spec only grows when an
implementation and tests exist.

## 0.2: Hardening the core (weeks)
- Warn on unknown properties (spec §10). Publish a machine-readable JSON Schema of `document.json` generated from `model/types.ts`.
- Rich text spans (bold/italic/colour runs inside one text node); paragraph spacing.
- `stack` layout container (vertical/horizontal, gap, padding, hug/fill) with deterministic semantics.
- Rotation and transforms; linear/radial gradients; image masks.
- Raster export (PNG/JPEG) via resvg-wasm; pixel visual-regression with thresholds.
- Fuzzing of ZIP/PNG/JPEG/font parsers; worker-thread rendering with memory/time caps.
- Asset history store for exact undo of `replace_asset`.
- Spec-first JSON Schema validation of packages in editors (VS Code schema association).

## 0.3: Print production (months)
- ICC profiles as assets; OutputIntent; XMP; **PDF/X-4** export verified by an independent preflight in CI.
- Spot colours (Separation), overprint, rich-black rules, total ink coverage check.
- PDF/A-2b and **Tagged PDF / PDF/UA** from roles, `a11y` and reading order, verified with veraPDF.
- HarfBuzz (WASM) shaping, UAX #14 line breaking, UAX #9 bidi, hyphenation patterns.

## 0.4: Editor (months)
- Browser editor as a client of the SDK: canvas viewport (Canvas2D/WebGPU) over the scene,
  inspector generated from schema.json, layers by node id, snapping, page management,
  token/theme editing, print preview with bleed/safe guides, history from inverse patches.
- Desktop first; touch and stylus input later; works offline.
- Embeddable build (web component) for third-party apps.

## 0.5: Ecosystem
- Template registry protocol: immutable versions, content hashes, signatures, SemVer, dependencies
  (shared component/font packages), lockfile `galley.lock`.
- REST API and hosted renderer (optional, same engine).
- Import adapters (lossy, clearly marked): SVG (allow-listed), Penpot, Figma (via API),
  Scribus .sla, IDML. PDF import only as background artwork plus OCR'd text suggestions.
- CRDT-backed collaborative editing (ops map 1:1 onto Automerge/Yjs changes).
- Semantic diff/merge driver for Git; review UI with visual side-by-side.

## 1.0: Stability
- Frozen format 1.0 with a migration from 0.x, conformance test suite, second independent
  implementation (e.g. Rust) to validate the spec, governance in place.

## Integrations (consumers, never dependencies)
- **KsięgaI / Dalvo**: invoice and report templates; the app supplies computed data, Galley renders.
- **Funeral-home software**: klepsydra templates with per-branch branding themes; the klepsydra
  "declarative definition + render on demand" storage model maps directly onto a package
  instance (template id@version + data + overrides).
- **Tovernet Związki**: pedigrees and certificates (pedigree tree = component recursion,
  which needs the `stack` layout and repeat-over-array for fixed nodes).
- **Ad Studio**: social/marketing graphics via batch variations, themes and raster export.
