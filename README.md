# Galley

**The source format for AI-native documents.**

Create structured, reusable graphical documents. Edit their data and design through semantic operations, validate their layouts, and compile them to PDF or SVG.

[Quickstart](docs/QUICKSTART.md) · [Examples](#examples) · [AI agents & MCP](docs/AI_AGENTS.md) · [SDK](docs/SDK.md) · [Specification](FORMAT_SPECIFICATION.md)

![Engine version](https://img.shields.io/badge/engine-0.3.0-blue)
![Format draft](https://img.shields.io/badge/format-0.1%20draft-lightgrey)
![License](https://img.shields.io/badge/license-Apache--2.0-green)

## PDF is the output. Galley is the source.

A PDF is excellent for distributing a finished document. It is not the most convenient source representation for an agent that needs to change a specific field, resize a table, preserve a brand layout or verify that the result still fits.

Galley treats graphical documents more like source code: a structured, versionable package, a compiler-like rendering engine, and diagnostics that humans and software can act on.

```text
              Humans / applications / AI agents
                       inspect | edit
                               v
          .galley package (design + data + assets)
                               |
                validate / layout / diagnostics
                               |
                         resolved scene
                          /          \
                        PDF          SVG
```

The same canonical model is used by the CLI, SDK and local MCP server. You can fill a template without changing its design, or edit the design without rewriting its business data.

## What Galley does

| Capability | Description |
| --- | --- |
| Structured source | JSON design, typed inputs, local assets, fonts, themes and translations |
| Precise and flowing layouts | Fixed-canvas elements alongside paginated flow, repeating table headings and split rows |
| Semantic editing | Stable node IDs, data/design modes, locks, atomic operations, revision checks and inverse patches |
| Compiler-like diagnostics | Stable error codes, element targets, geometry measurements and suggested fixes |
| Portable rendering | JavaScript core with PDF and SVG output, plus a separate Node filesystem entry point |
| Reproducibility | Bundled assets, hashes, pinned engine versions and deterministic-output regression tests |
| Agent integration | Local MCP tools for inspecting, editing, validating, previewing and exporting documents |

Galley is independent of any particular AI model, accounting platform or design editor. It has no embedded scripting facility and uses a bounded expression language for document bindings.

**Status:** engine 0.3.0; package format 0.1 (draft). This is early software, not a stable 1.0 specification. The SDK can be built and packaged locally; there is no public npm release or hosted MCP service provided by this repository. PDF/X, PDF/A and PDF/UA conformance is not claimed.

## Quickstart

Requires Node.js 24+ and pnpm.

```sh
git clone https://github.com/quarzasiphix/galley.git
cd galley
pnpm install --frozen-lockfile

node bin/galley.mjs validate examples/invoice-nekrolog --profile pdf
node bin/galley.mjs export examples/invoice-nekrolog --profile pdf --out out/invoice.pdf
node bin/galley.mjs render examples/invoice-nekrolog --out out/preview
```

Try an atomic field edit on a separate copy:

```sh
node bin/galley.mjs set examples/invoice-nekrolog --field document.number --value INV-0007 --out out/custom
node bin/galley.mjs validate out/custom --profile pdf
node bin/galley.mjs export out/custom --profile pdf --out out/custom.pdf
```

See the [step-by-step quickstart](docs/QUICKSTART.md) for package creation, editing and sharing.

## Examples

| Example | What it demonstrates |
| --- | --- |
| [Funeral announcement](examples/funeral-announcement) | Fixed A5 layout, bleed, crop marks, typography, images, themes and Polish grammatical expressions |
| [Multipage invoice](examples/invoice) | A4 flow, repeating table headings, page numbers, localized data and totals |
| [Elegant invoice](examples/invoice-elegant) | Serif letterhead, variable-height content, item descriptions and VAT summaries |
| [Nekrolog invoice](examples/invoice-nekrolog) | Ornamental letterhead, framed tables, company branding, long-name and logo regression cases |

All examples are intended to use fictional document data. The invoice examples illustrate presentation rather than tax or accounting calculation.

## A document that AI can understand

A Galley package is a directory or a ZIP-based .galley file:

```text
manifest.json       Identity, version, asset registry, export profiles
document.json       Pages, elements, components, styles and flow
schema.json         Typed input contract (optional)
data.json           Current or sample values (optional)
tokens.json         Design tokens (optional)
themes/             Theme overrides
locales/            Translations
fonts/  assets/     Bundled resources
tests/              Regression fixtures
```

A text element has a stable identity and a binding, rather than a hardcoded value in rendering code:

```json
{
  "id": "invoice-number",
  "type": "text",
  "x": 18,
  "y": 45,
  "width": 100,
  "height": "auto",
  "style": "body",
  "content": "{{ document.number }}"
}
```

Agents can address inputs and nodes through semantic operations. For example, filling a field does not require regenerating the page:

```json
{
  "mode": "data",
  "requireNoNewErrors": true,
  "ops": [
    {
      "op": "set_field",
      "path": "document.number",
      "value": "INV-0007"
    }
  ]
}
```

See [authoring](docs/AUTHORING.md) and [the AI protocol](AI_PROTOCOL.md).

## Use Galley with AI agents

Galley includes a local stdio Model Context Protocol server:

```sh
node bin/galley.mjs mcp --root /absolute/path/to/documents
```

A compatible agent can inspect a package, dry-run edits, receive validation diagnostics, examine final layout geometry, render a preview and export a PDF.

```text
Inspect -> Plan -> Dry run -> Validate -> Apply -> Preview -> Export
                     ^           |
                     +-- Fix <---+
```

This feedback loop is the central design goal: an agent should be able to locate and correct a layout defect without guessing from pixels alone. Visual review is still useful.

[Connect an MCP client](docs/AI_AGENTS.md) · [Full AI protocol](AI_PROTOCOL.md)

## Use Galley in applications

Build and pack the SDK from the checkout using pnpm build and pnpm pack. The portable core is exposed as galley, with filesystem operations in galley/node. Install the generated tarball in the consuming project.

```ts
import { writeFileSync } from 'node:fs';
import { loadPackage, validate, exportPdf } from 'galley/node';

const { pkg, diagnostics } = loadPackage('examples/invoice-nekrolog');
const options = { profile: 'pdf' };
const report = validate(pkg, options, diagnostics);
if (!report.ok) throw new Error(JSON.stringify(report.diagnostics));

const pdf = exportPdf(pkg, options);
if (pdf.diagnostics.errors.length) throw new Error('Rendering failed');
writeFileSync('invoice.pdf', pdf.bytes);
```

The browser/worker entry point accepts package bytes without filesystem access. See the [SDK guide](docs/SDK.md) for byte loading, semantic transactions and production integration.

## Documentation

| Start here | Reference and internals |
| --- | --- |
| [Quickstart](docs/QUICKSTART.md) | [Package format specification](FORMAT_SPECIFICATION.md) |
| [Authoring templates](docs/AUTHORING.md) | [Architecture](ARCHITECTURE.md) |
| [CLI reference](docs/CLI.md) | [Rendering strategy](RENDERING_STRATEGY.md) |
| [SDK integration](docs/SDK.md) | [AI protocol](AI_PROTOCOL.md) |
| [AI agents and MCP](docs/AI_AGENTS.md) | [Security model](SECURITY_MODEL.md) |
| [Contributing](CONTRIBUTING.md) | [Vision](VISION.md) · [Roadmap](ROADMAP.md) |

## Development

```sh
pnpm check
pnpm build
node bin/galley.mjs test examples/invoice-nekrolog
```

The test suite includes architecture, security and document-rendering regression checks. Optional Poppler tools (pdftotext and pdfinfo) provide independent PDF checks when installed.

Read [CONTRIBUTING.md](CONTRIBUTING.md) before submitting changes. See [SECURITY.md](SECURITY.md) for vulnerability reporting.

## License

Engine and tooling: [Apache-2.0](LICENSE). Example fonts are distributed under their respective SIL Open Font License terms; consult the package manifests and bundled licence files for template and asset licensing.
