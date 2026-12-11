# Architecture

## Layers

Each stage has one input and one output type, and dependencies point downwards only. The
layering is enforced by `test/architecture.test.ts`.

```
                 clients:   cli/   mcp/   (future: editor, REST, SDK bindings)
                              │      │
 7  SDK facade               src/index.ts  ── stable public API
 6  agent/      inspect: model-derived summary for agents
 5  ops/ diff/   semantic operations → RFC 6902 patches, transactions, undo; semantic diff
 4  validate/ render/   whole-document checks │ Scene → SVG, Scene → PDF
 3  layout/     binding + text layout + pagination: Package → Scene
 2  schema/ bind/ text/ scene/   structure & data validation │ tokens, colour │ fonts, shaping │ Scene types
 1  pkg/ expr/ image/   ZIP + package I/O │ expression language │ PNG/JPEG
 0  util/ model/   diagnostics, units, hashing, safe JSON │ the format's TypeScript types
```

The pipeline required by the brief maps onto these modules as follows:

| Stage | Module | Input → Output |
|---|---|---|
| 1. Document representation | `model/`, `pkg/` | files → `GalleyPackage` |
| 2. Data binding | `expr/`, `bind/`, part of `layout/` | package + data + locale + theme → resolved values |
| 3. Layout computation | `text/`, `layout/` | resolved nodes → positioned boxes/lines, pagination |
| 4. Scene graph | `scene/` | renderer-neutral display list (pt, y-down, node ids) |
| 5. Rendering | `render/svg.ts`, `render/pdf/` | Scene → bytes |
| 6. Export | `index.ts` `exportPdf/exportSvg` | export profile → rendering options |
| 7. Validation | `schema/`, `validate/` | package (+ scene) → diagnostics |

## Key decisions (ADR summaries)

Every decision has a rationale. The format-level ones are repeated in FORMAT_SPECIFICATION.md.

**ADR-1: The JSON model is the single source of truth.** SVG/PDF are compiled outputs and
`previews/` is derived and excluded from packing. The editor will edit the model, not
SVG. *Why:* competing representations always drift. *Cost:* the editor needs a model-aware
renderer, which it gets by reusing layout + scene.

**ADR-2: Scene graph as the only renderer interface.** Renderers never see expressions,
tokens, units or styles. *Why:* adding a backend (raster, HTML, Skia) is mechanical, and
validators can check geometry that is renderer-independent. *Cost:* features that a backend
could do natively (e.g. SVG text) are flattened.

**ADR-3: Stable string ids on every node; operations address ids, not indices.** *Why:*
agents, locks, comments, diffs and CRDTs all need identity. JSON Pointer indices change when
siblings are inserted.

**ADR-4: No executable code; a pure expression language.** The language has no loops, no
user-defined functions, no host access, a step limit and length limits. *Why:* untrusted
packages must be safe to render, and expressions must stay statically analysable (binding
checks, "which nodes use this field").

**ADR-5: Fonts only from the package; locale formatting implemented in-house.** *Why:*
reproducibility. System fonts and `Intl` (ICU version) vary between machines.

**ADR-6: Single npm package with internal layers (for now).** *Why:* lower overhead on
constrained machines and no build step (Node ≥ 24 strips types natively). The layering
test keeps boundaries honest, so splitting into `@galley/core`, `@galley/pdf`, … later is
mechanical.

**ADR-7: Own PDF writer.** *Why:* determinism (no timestamps, content-derived `/ID`), exact
control over TrimBox/BleedBox/marks, and a small audit surface. *Cost:* PDF/X features must be
built and verified by us (see RENDERING_STRATEGY.md).

**ADR-8: fontkit now, HarfBuzz later.** fontkit is pure JS (no native build on ARM/musl) and
handles Latin/Cyrillic/Greek kerning, ligatures and marks. Complex scripts need HarfBuzz;
the `Shaper` class is the seam.

**ADR-9: Validation as data.** Diagnostics have stable `code`, `severity`, `kind`
(`defect`/`advice`), `target` (node id/field), optional `hint`. *Why:* agents can act on
them and CI can gate on them. Changing a code is a breaking change.

**ADR-10: Portable core; pako is the second runtime dependency.** The core (`galley`) uses no
Node built-ins or `Buffer`: bytes are `Uint8Array`, SHA-256 is a small synchronous TS
implementation, and (in)flate is pinned pure-JS `pako` on every platform. Filesystem I/O, the CLI
and the MCP server live behind `galley/node` (`src/node.ts`). *Why:* consumers render in browsers,
Android WebViews and Workers; and one deflate implementation makes PDF bytes identical on every
platform, so golden hashes no longer depend on the zlib build. *Cost:* pako is slower than native
zlib (acceptable for documents) and is one more dependency, already present via fontkit's tree.
Enforced by `test/architecture.test.ts`.

## Data flow of one render

```
load (pkg/io) ─► verify hashes ─► layout(pkg, {data, locale, theme})
   │                               ├─ tokens := DTCG(tokens.json ⊕ theme)
   │                               ├─ scope  := data ⊕ {$t: locale strings, $doc, $page}
   │                               ├─ per page: fixed nodes │ flow → N pages
   │                               └─ diagnostics (overflow, glyphs, bindings…)
   ▼
Scene ─► renderPdf / renderPageSvg ─► bytes
   └──► validate (geometry/print/a11y checks) ─► report
```

## Extension points

- **New node types**: model type + structural rule + layout case + (if new primitive) scene
  item. Unknown node types are errors, never ignored, so older engines fail loudly.
- **New filters**: `expr/expr.ts` FILTERS (pure functions only).
- **New renderers**: consume `Scene`.
- **New checks**: `validate/validate.ts` (scene-level) or `schema/document.ts` (static).
- **Reverse-DNS extension keys** (`org.example.*`) in `$extensions`-style maps are reserved
  for vendor data that engines must preserve but may ignore.

## What is deliberately missing in 0.1

Rich text spans, auto-layout (stack/flex), rotation/transforms, gradients, masks, spot
colours, ICC management, raster export, an editor, a REST API and a registry. See ROADMAP.md.
