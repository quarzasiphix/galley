# Contributing to Galley

Galley is an early reference implementation of an open document format. Contributions that improve correctness, portability, diagnostics, authoring and reproducibility are welcome.

## Development

Use Node.js 24 or newer and the pnpm version pinned in package.json.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
node bin/galley.mjs test examples/funeral-announcement
node bin/galley.mjs test examples/invoice
node bin/galley.mjs test examples/invoice-elegant
node bin/galley.mjs test examples/invoice-nekrolog
```

Poppler tools (pdftotext and pdfinfo) enable optional independent PDF checks when both are installed.

## Contribution expectations

- Read [AGENTS.md](AGENTS.md) and [ARCHITECTURE.md](ARCHITECTURE.md).
- Update the format specification, model types, structural validation, rendering and tests together when adding a format feature.
- Preserve public diagnostic codes and operation semantics where possible.
- Keep the portable core independent of Node filesystem APIs.
- Keep examples fictional and assets appropriately licensed.
- Add a minimal regression fixture for a reported bug.
- Avoid updating golden hashes unless an intentional rendering change warrants it; explain the reason.

For a layout bug, provide a minimal package, engine version, expected result and diagnostic codes. Remove all personal information before sharing. For major format or architecture proposals, explain the use case and compatibility implications before implementing.

## Pull requests

Keep changes focused. Describe what changed, how it was verified and any known limitations. Include rendered previews when making visual changes. Do not claim PDF/X, PDF/A or PDF/UA compliance without implemented and independently verified conformance.

## Security

Do not publish exploit details, credentials or sensitive documents in public issues. See [SECURITY.md](SECURITY.md) for disclosure guidance.
