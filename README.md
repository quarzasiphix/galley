# Galley

**An open, AI-native source format and toolchain for graphical documents.**
PDF is the compiled output; a Galley package is the source.

```
 package (JSON + fonts + assets)  ──validate──►  diagnostics (overflow, glyphs, bleed, ppi…)
        ▲   │
  ops   │   └──layout──► scene ──► PDF (vector, subset fonts, trim/bleed)  ──► print / archive
 (CLI, MCP, SDK, editor)        └──► SVG previews
```

- **One canonical model** (`document.json` + typed `schema.json` + `data.json` + DTCG `tokens.json`).
  Designers, developers and agents all edit the same model.
- **No executable code.** A small pure expression language handles bindings, so untrusted packages are safe to render.
- **Stable ids, locks and semantic operations** compiled to RFC 6902 JSON Patch: atomic transactions, undo, optimistic concurrency.
- **Validation as a compiler pass**, with stable codes that separate defects from advice.
- **Deterministic output**: the same package and pinned engine give byte-identical PDFs.
- **Local-first**: Node ≥ 24 and one pure-JS dependency (fontkit). No account, browser or native code.

> Status: **0.1 proof of concept.** The format is a draft and will change. PDF output is vector and
> print-box-correct but **not PDF/X** (see [RENDERING_STRATEGY.md](RENDERING_STRATEGY.md)).

## Quick start

```sh
pnpm install
node bin/galley.mjs inspect  examples/funeral-announcement
node bin/galley.mjs validate examples/funeral-announcement --profile print
node bin/galley.mjs set      examples/funeral-announcement --field deceased.fullName --value "Anna Przykładowa" --out /tmp/anna
node bin/galley.mjs export   /tmp/anna --profile print --out out/anna.pdf
node bin/galley.mjs render   examples/invoice --out out/invoice-svg
node bin/galley.mjs export   examples/invoice --profile pdf-pl --out out/faktura.pdf
node bin/galley.mjs diff     examples/funeral-announcement /tmp/anna
node bin/galley.mjs test     examples/invoice
node bin/galley.mjs pack     examples/invoice out/invoice.galley
```

Agents: `node bin/galley.mjs mcp --root <documents-dir>` (see [AI_PROTOCOL.md](AI_PROTOCOL.md)).

SDK:

```ts
import { loadPackage, applyTransaction, validate, exportPdf } from 'galley';
const { pkg } = loadPackage('examples/invoice');
const r = applyTransaction(pkg, { mode: 'data', ops: [{ op: 'set_field', path: 'invoice.number', value: 'INV/7' }] });
if (validate(r.pkg).ok) writeFileSync('invoice.pdf', exportPdf(r.pkg, { profile: 'pdf' }).bytes);
```

## Examples

| Package | Demonstrates |
|---|---|
| [`examples/funeral-announcement`](examples/funeral-announcement) | Polish klepsydra, A5 landscape, 3 mm bleed, crop marks, CMYK black, photo clipped to an ellipse, conditional symbol components, grammatical gender and CLDR plurals, shrink-to-fit name, theme |
| [`examples/invoice`](examples/invoice) | Multipage A4 flow: 42-line table with repeating header, running head, page x/y, totals kept together, EN/PL locales and number formats |

## Documents

[DOCUMENT_STUDIO_PLAN](DOCUMENT_STUDIO_PLAN.md) · [INVOICE_TEMPLATES_PLAN](INVOICE_TEMPLATES_PLAN.md) · [VISION](VISION.md) · [RESEARCH](RESEARCH.md) · [ARCHITECTURE](ARCHITECTURE.md) ·
[FORMAT_SPECIFICATION](FORMAT_SPECIFICATION.md) · [RENDERING_STRATEGY](RENDERING_STRATEGY.md) ·
[AI_PROTOCOL](AI_PROTOCOL.md) · [SECURITY_MODEL](SECURITY_MODEL.md) · [MVP_SCOPE](MVP_SCOPE.md) ·
[ROADMAP](ROADMAP.md) · [BUSINESS_STRATEGY](BUSINESS_STRATEGY.md) · [AGENTS](AGENTS.md)

## Development

```sh
pnpm check          # typecheck + 49 tests (node:test)
```

The tests use poppler (`pdftotext`, `pdfinfo`) as an independent PDF parser when it is installed.

## Licence

Code: Apache-2.0. Example fonts: Noto (SIL OFL 1.1, see `examples/*/fonts/OFL.txt`).
Example data is fictional.
