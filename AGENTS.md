# AGENTS.md

Instructions for AI agents working **on this repository** (the Galley engine and spec).
For agents editing **documents**, read AI_PROTOCOL.md §6 and use `galley inspect` / the MCP server.

## Orientation
- Node ≥ 24, ESM, TypeScript run directly by Node (type stripping): no build step.
  The portable SDK is built to dist/ with pnpm build; the checkout CLI and MCP run source directly.
  Write only erasable TS syntax (no `enum`, `namespace`, parameter properties). Use `.ts` extensions in relative imports and `import type` for types.
- Public portable API: `src/index.ts`. Node filesystem entry: `src/node.ts`. CLI: `src/cli/main.ts`. MCP: `src/mcp/server.ts`.
- Layers (lower never imports higher, enforced by `test/architecture.test.ts`):
  `util,model` → `pkg,expr,image` → `schema,bind,text,scene` → `layout` → `render,validate` → `ops,diff` → `agent` → `index` → `mcp` → `cli`.
- The spec is FORMAT_SPECIFICATION.md. `src/model/types.ts` mirrors it. Change both together.

## Commands
```
pnpm install                 # runtime deps: fontkit and pako
pnpm check                   # typecheck + node --test
pnpm build                   # portable and Node SDK entries
node bin/galley.mjs test examples/funeral-announcement
node bin/galley.mjs test examples/invoice
node bin/galley.mjs test examples/invoice-elegant
node bin/galley.mjs test examples/invoice-nekrolog
node scripts/update-fixtures.ts   # only after an intended rendering change; explain why in the commit
```

## Public documentation
- Update README.md and the relevant guides in docs/ when changing public capabilities or workflows.
- Keep format version, engine version, SDK availability and conformance claims distinct.

## Rules
- Keep runtime dependencies limited to fontkit and pako unless an ADR in ARCHITECTURE.md justifies more. The portable core must not import Node APIs.
- Determinism: no `Date.now()`, `Math.random()`, `Intl`, system fonts or locale-dependent APIs in
  layout/render paths. Output bytes are covered by `fixtures/pdf-hashes.json`.
- Diagnostic codes, op names and filter names are public API. Add new ones freely. Renaming one is a breaking change.
- Separate `defect` from `advice` in new checks. Never claim PDF/X, PDF/A or PDF/UA conformance that is not implemented and externally verified.
- Untrusted input everywhere: new parsers need limits and tests with hostile input (see `test/security.test.ts`).
- Every new format feature needs: spec text, a type, a structural check, layout/render support, and a test or example.
- Example data must be fictional. Never commit real personal data (funeral notices contain it).
