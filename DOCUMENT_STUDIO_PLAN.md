# Document Studio plan (Galley Phase 0 + KsięgaI Phase 1)
Created: 2026-11-27
Last modified: 2026-12-11

Goal: a business-aware Document Studio. Businesses create their own templates, define typed
variables, get generated input forms, bind fields to business records, and produce validated
documents without custom development. Galley stays independent of KsięgaI. KsięgaI is a consumer.

## Status

| Item | State |
|---|---|
| Galley 0.1 (engine, CLI, MCP, examples, CI) | ✅ released `v0.1.0` (private pre-release) |
| KsięgaI `document-output` pipeline (one renderer per document kind, one delivery helper) | ✅ on ksiegai `main` (checked 2026-12-11); `invoiceRenderer` still has no callers |
| Invoice templates pilot (`invoice.elegant`, per-company renderer) | 📝 planned 2026-12-11: [INVOICE_TEMPLATES_PLAN.md](INVOICE_TEMPLATES_PLAN.md) + ksiegai `docs/plans/galley-invoice-templates/`. Needs Phase 0 steps 1–2 first |
| Galley Phase 0 (contracts capabilities) | ⏳ not started (only investigated) |
| KsięgaI Phase 1 (service agreement slice) | ⏳ not started |

## Decisions already made

1. **Galley stays independent.** No KsięgaI types or business logic in Galley. Amount-in-words and
   Polish grammar are generic locale formatting, so they can live in Galley. Contract rules cannot.
2. **SDK for applications, MCP optional.** KsięgaI calls the SDK directly. MCP is for local agents only.
3. **One canonical model, two editing experiences:** flow documents (contracts, letters) and
   fixed-canvas documents (klepsydra, certificates). Both edit the same `document.json`.
4. **Evidence = original bytes.** Finalized and signed PDFs are stored as the exact original bytes.
   Deterministic re-rendering is an extra verification check (hash compare), never a replacement.
5. **Finalized documents are immutable.** A finalized document stores a snapshot: template id +
   *published* version + content hash, resolved variable values, selected clauses, branding
   snapshot and PDF bytes. Later template, clause or business-profile changes never touch it.
6. **Wording ≠ obligations.** Template text renders values. Amounts, dates and payment terms stay
   structured in the Contracts domain (`invoicing.contracts`) and are the source for the template,
   never parsed back from the text. The Contracts/Documents boundary
   (`apps/app/docs/architecture/CONTRACTS_DOCUMENTS_BOUNDARY.md`) is kept.

## Phase 0: Galley capabilities for long-form contracts (TODO, in order)

1. **Portable runtime.** Core must not import `node:*` or use `Buffer`. Node-only usage today:
   `pkg/zip.ts`, `image/png.ts`, `render/pdf/writer.ts`, `render/pdf/pdf.ts`, `render/svg.ts`,
   `util/hash.ts`, `text/fonts.ts`, `ops/ops.ts`, `agent/inspect.ts`.
   - Deflate/inflate: use `pako` (pure JS, pinned) everywhere, Node included. This also makes PDF
     bytes identical on every platform, because today they differ by zlib build (Alpine vs official
     Node). The per-zlib fixtures can then collapse into one entry.
   - SHA-256: small sync pure-TS implementation (WebCrypto is async).
   - Bytes: `Uint8Array` helpers (latin1 encode, concat, UTF-16BE) instead of `Buffer`.
   - Split entries: `galley` (portable core: load from bytes, layout, render, validate, ops) and
     `galley/node` (fs load/save, CLI, MCP). Extend `test/architecture.test.ts`: no `node:` imports
     in the core.
2. **Build + installable pinned SDK.** `tsc` emit with `rewriteRelativeImportExtensions` →
   `dist/*.js` + `.d.ts`; `pnpm pack` → `galley-0.2.0.tgz`.
   - Distribution blocker: the repo is private, and Cloudflare Pages builds KsięgaI. A private git
     dependency needs a token there. Options: (a) vendored tarball in ksiegai
     (`vendor/galley-0.2.0.tgz`, `"galley": "file:vendor/galley-0.2.0.tgz"`), which is pinned and needs no
     auth (**recommended to start**); (b) GitHub Packages with a CI token; (c) public npm. **Owner decision.**
3. **Flow engine rewrite as items + paginator.** Blocks become a flat list of items: lines, rows,
   boxes, discardable spacers and forced breaks, carrying `keepWithNext` / `keepTogether` group ids.
   A separate paginator places them. This makes the remaining rules simple and testable:
   - keep-with-next (headings, clause titles), keep-together (sections, signature blocks),
     widows/orphans as line chains, table header repetition, spacers dropped at a page top.
4. **Rich text spans.** `content: string | Inline[]` with
   `Inline = { text, bold?, italic?, underline?, color?, link? }`. Expressions work inside span text.
   This is the shape a ProseMirror/Tiptap editor maps to 1:1.
5. **Structured sections and nested clause numbering.**
   - New flow blocks: `heading`, `section { title?, numbered?, children, keepTogether?, visible?,
     repeat?, as? }`.
   - Numbering scheme per flow, e.g. `levels: ["§ {n}", "{n}.", "{n})"]`. Hidden (conditional)
     sections are skipped, so numbers never have gaps. Level 2+ labels hang in a left gutter.
   - `repeat` renders a section per array item (payment schedule, annexes).
6. **Headers, footers, signature blocks.** These already work via page `children` + `$page`. Add an
   example signature block (keepTogether box, two columns) and keep-with-previous for it.
7. **Locale formatting.** Add a `words` filter (integers to words: pl, en) and `moneyWords:"PLN"`
   with currency gender (dwa złote, dwie korony) and `56/100` grosze. Generic i18n only.
8. **Benchmark** (`scripts/bench.ts`): a 50-page contract (layout ms, PDF ms, subset ms, memory) on
   the phone, in CI and in a browser.
   - Supabase Edge Functions: **not assumed suitable**. They have a CPU-time limit per request
     (verify the current figure in the Supabase docs), and Deno is not installed here. Test with a
     deployed preview function only with approval. Until then, render in the browser and store the
     original bytes.
9. Release `v0.2.0` with format 0.2 spec updates (FORMAT_SPECIFICATION.md) and an example
   `examples/service-agreement` (fictional, **not legally reviewed**).

## Phase 1: KsięgaI service agreement slice (TODO)

1. **Reuse, don't duplicate.** `documents.document_templates` (≈3 rows, HTML + `variables`, no UI)
   and `documents.generated_documents` (`content_html`, `variables_filled`, `linked_contract_id`)
   already exist.
   - Proposal: extend them (template: `format = 'galley'`, `package_path`, `version`, `status
     draft|published`, `content_sha256`; generated: `template_version`, `snapshot jsonb` (values
     only), `pdf_file_path`, `pdf_sha256`, `finalized_at`) instead of a parallel system.
   - One migration file, idempotent. Write it, log it in `apps/app/docs/db/PENDING.md`, then
     `db:return` rehearsal on the **laptop**. Apply only with approval.
   - Template packages are stored once per published version in storage. A database row holds
     metadata only, per the database-efficiency rules.
2. **Typed business variable registry** (in KsięgaI, not Galley): `company.*`, `customer.*`,
   `contract.*`, each with a type, label and an **authorized resolver** that reads through the
   existing gateway/edge functions with the user's business-profile access.
   - Custom template variables live in the template's `schema.json`, so they need no DB schema change.
3. **Workflow:**
   1. load a published template version;
   2. generate the form from `schema.json`;
   3. pick a company and customer;
   4. resolve the registry variables;
   5. fill in custom fields;
   6. choose optional clauses;
   7. preview (SVG);
   8. validate and export (PDF via the `document-output` renderer `engine: 'galley'`);
   9. finalize: store the snapshot + PDF bytes + SHA-256;
   10. link to the `invoicing.contracts` row;
   11. share and sign through the existing `/share/:slug` + `contracts.sign` (pdf-lib stamping on the
       stored bytes).
4. **Reusable clauses (later):** clause = versioned Galley fragment (a `section` subtree + its
   schema slice). The company clause library is a table of published clause versions. Templates
   reference clause@version, which is resolved at publish time into the immutable template version.

## Future editor (architecture only)

The editor's four sections map onto package files:

| Editor section | Package file |
|---|---|
| Content | `document.json` blocks and sections |
| Variables | `schema.json` + registry bindings |
| Appearance | `tokens.json` / themes / styles |
| Settings | `manifest.json`: paper, exports, locales |

- **Mobile-first:** a single-column block list, a bottom-sheet inspector and a preview toggle.
- **Desktop:** three panes (outline, canvas, inspector).
- Blocks use drag-and-drop. Inline editing uses Tiptap/ProseMirror mapped to `Inline[]`, with
  variable chips as `{{ }}` nodes.
- Every edit is a Galley op, which gives undo/redo for free.
- Publishing freezes a version. Version history comes from `diffPackages`.

## Open questions for the owner

- SDK distribution: vendored tarball vs GitHub Packages vs public npm.
- Reuse/extend `documents.document_templates` (recommended) or a new `documents.studio_*` set of tables.
- Who reviews the legal wording of the first service agreement before real use.

## KsięgaI `document-output` follow-ups

- Migrate the invoice callers (`ShareInvoiceDialog`, `useInvoicePdfActions`, `IncomeList`,
  `InvoicePdfPreviewSurface`, `SharedInvoicePanel`, `pages/public/ShareDocuments`) to `invoiceRenderer`.
- **Bug to verify:** invoice PDFs are an html2canvas JPEG on one A4 page (`shared/lib/pdf-utils.ts`
  `generateInvoicePdfBlobFromTemplate`). Long invoices are probably cut off, and the text is not selectable.
- ~~Push `feat/document-output` and open a PR when approved~~ (merged to ksiegai `main`; status 2026-12-11) (UI flows not clicked through on the phone:
  capital declaration download, loan agreement download, decision PDF upload, legal response,
  klepsydra PNG/PDF export).
