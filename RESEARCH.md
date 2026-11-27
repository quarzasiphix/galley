# Research: existing technologies and where the gap is

Method: this review is based on working knowledge of each technology, with spot checks of
recent facts (marked ✓ with sources at the end). It is a design input, not a market study.
Facts that drive decisions should be re-verified before publishing.

## Summary of findings

| Technology | Solves well | Does not solve (for our goal) | Decision |
|---|---|---|---|
| **PDF / PDF/X / PDF/A / PDF/UA** | Final, device-independent distribution; print exchange (PDF/X); archiving; accessibility | Semantic editing, data binding, stable element identity, diffable source | **Output target.** Never the source. |
| **SVG** | Open vector scene description; universal viewers | Pagination, print boxes, CMYK, text layout (no wrapping in SVG 1.1), templating; scripts make it unsafe | **Preview/output target**, and path syntax reused for vector shapes. |
| **OpenDocument (ODF)** | ZIP + XML package, `mimetype` first entry, manifest, standardised (ISO/IEC 26300) | Office/flow semantics, XML-heavy, no typed data binding, not designed for agents | **Borrow packaging conventions** (mimetype entry, manifest). |
| **OpenRaster** | Simple open layered raster exchange (ZIP + stack.xml) | Raster only; no vector, text or layout | Confirms that a "ZIP + manifest + layers" approach works. Nothing to reuse. |
| **Typst** | Excellent modern typesetting, fast incremental compiler, good PDF output; PDF/A (0.14) ✓ and PDF/UA ✓ support | Source is a Turing-complete language, so agents cannot edit it without rewriting code. No visual editing of the same source. No PDF/X found ✓ | **Inspiration** for the compiler model. Possible future *backend* for flow text. Not the source format. |
| **LaTeX** | Mature typesetting, huge ecosystem | Macro language, slow, fragile, hostile to visual editing and to safe sandboxing | Not reused. |
| **HTML/CSS Paged Media, Paged.js** | Huge ecosystem, flow layout, accessible structure; Paged.js polyfills margin boxes/page counters | Browser rendering differs between engines and versions; CMYK/PDF-X weak; positioned design is awkward; a browser in the build | **Future optional export** (HTML) and a source of ideas for flow features (page counters, running heads). |
| **Penpot** | Open-source design tool, SVG-centric, self-hostable; now has an MCP server ✓ | Format bound to the app; no typed template data; print production is not a focus | Integration target (import/export adapter), not foundation. |
| **Figma document model** | Proven scene graph: nodes with stable ids, components/instances with overrides, variables, auto layout, constraints. MCP server for agents ✓ | Proprietary and cloud-bound; no print pipeline | **Borrow concepts**: components + instances + params, variables → tokens, stable node ids. |
| **Scribus** | Open DTP with real print features (CMYK, ICC, PDF/X) | Desktop app; XML format (.sla) bound to it; no data-binding model | Reference for print features; possible import source. |
| **OpenUSD** | Layered composition, non-destructive overrides, schemas, references | 3D-centric and heavyweight | **Borrow concept**: instance data layered over a template, and a strict schema/extension story. |
| **Skia** | Production 2D rasteriser, PDF backend, used by Chrome/Android | Large native dependency; PDF backend not PDF/X oriented | Candidate **raster backend** (via CanvasKit/WASM) later. |
| **resvg** | Correct, small, deterministic SVG rasteriser (Rust/WASM) | SVG only | **Likely raster backend**: render our SVG output to PNG reproducibly. Not added yet (phone constraints). |
| **Canvas / WebGPU** | Interactive rendering in browsers | Not deterministic across GPUs/drivers; no PDF | **Editor viewport only**, never the reference output. |
| **HarfBuzz** | Reference OpenType shaping for all scripts | — | **Planned shaping backend** (harfbuzzjs WASM). MVP uses fontkit. |
| **fontkit** | Pure-JS font parsing, OpenType layout, subsetting | Weaker complex-script shaping than HarfBuzz | **Used now** (only runtime dependency). |
| **JSON Patch (RFC 6902) / JSON Pointer (RFC 6901) / Merge Patch (RFC 7386)** | Standard, tool-supported change and addressing formats | Index-based paths are unstable under concurrent edits | **Wire format for changes**, wrapped by id-addressed semantic ops. |
| **CRDTs (Automerge, Yjs)** | Conflict-free collaborative editing | Opaque history format; overkill for single-writer agents | **Later**, for collaboration. The ops are designed to map onto them. |
| **W3C Design Tokens (DTCG) 2025.10** ✓ | First stable vendor-neutral token format; aliases; resolver module for themes ✓ | No CMYK colour space | **Adopted** for `tokens.json`, plus an `$extensions` key for exact CMYK. |
| **JSON Schema 2020-12** | Ubiquitous typed data description; forms can be generated from it | Full spec is large | **Adopted (subset)** for template input schemas. |
| **MCP (Model Context Protocol)** | Standard way to expose tools to agents; Figma and Penpot both ship servers ✓ | — | **Adopted** as the agent interface. |
| **Declarative layout engines (Yoga/flexbox, CSS grid, cassowary)** | Responsive, constraint-based layout | Constraint solvers make output hard to predict and hard to validate | **Deferred**. 0.1 has absolute positioning plus a paginated flow. A stack/flex layout is planned with explicit, deterministic semantics. |

## Where the real gap is

Each piece exists somewhere. **The combination does not**:

1. a **declarative, safe, diffable** document source (unlike Typst/LaTeX/HTML+JS), that
2. supports **both fixed design and paginated flow** (unlike SVG, and unlike Figma for print), with
3. **typed template inputs** and a pure binding language, and
4. **stable ids, locks and semantic operations** for agents (unlike PDF and code-based formats), and
5. a **print-aware validator and compiler** (bleed, trim, glyph coverage, image resolution, overflow), that is
6. **open, local and embeddable**.

Penpot and Figma come closest on points 1 and 4, but they are applications, not formats.
Typst comes closest on point 5, but it is a programming language. Galley's bet is the
**infrastructure layer between them**.

## Trade-offs we accept

- **JSON, not XML or a custom DSL.** JSON is less pleasant to write by hand than a DSL. In exchange, every language, editor and LLM can read and write it, JSON Schema/Patch/Pointer apply directly, and nobody needs a parser. Humans normally edit through tools; the format optimises for correctness and diffability.
- **No scripting.** Some designs will need computation that our expression language cannot do. The answer is to compute in the calling application and pass data in. Sandboxed WASM "functions" stay a deliberate, future, opt-in extension.
- **Own PDF writer.** A focused writer (≈400 lines) gives determinism and full control of
  print boxes, at the cost of re-implementing what pdf-lib or Skia already do. Hard
  print features (ICC/OutputIntent, PDF/X) will be added carefully and verified externally.
- **Fonts only from the package.** Larger packages, but reproducible rendering and no "works on
  my machine" font substitution.

## Sources for spot-checked facts

- Typst 0.14 (PDF/A, PDF/UA): https://typst.app/blog/2025/typst-0.14 , https://typst.app/docs/changelog/0.14.0/
- Typst 0.15 (2026): https://typst.app/blog/2026/typst-0.15 ; PDF standards reference: https://typst.app/docs/reference/pdf/
- DTCG Format Module 2025.10 (first stable): https://www.w3.org/community/reports/design-tokens/CG-FINAL-format-20251028/ ; Resolver module: https://www.w3.org/community/reports/design-tokens/CG-FINAL-resolver-20251028/
- Figma MCP: https://www.figma.com/blog/design-systems-ai-mcp/ ; Penpot MCP: https://help.penpot.app/mcp/
