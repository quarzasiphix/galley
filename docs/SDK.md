# SDK integration

The Galley 0.3.0 SDK separates a portable core from Node-specific filesystem I/O.

| Entry point | Use |
| --- | --- |
| galley | Byte-based package loading, transactions, layout, validation, PDF and SVG |
| galley/node | Core API plus filesystem loading and saving |

The core is designed for browser, WebView and worker bundlers as well as Node. Check your target environment, bundle and resource constraints rather than assuming all deployments are supported.

## Install from source

The repository is currently marked private in package.json (an npm publication safeguard, independent of GitHub visibility). Do not use npm install galley from the public registry as an installation instruction for this project.

From a checkout, run pnpm install --frozen-lockfile and pnpm build. The emitted JavaScript and declarations are in dist/. The SDK can be packed with pnpm pack and installed in another project from the generated tarball. Pin and verify the tarball you distribute. The checkout CLI and MCP launcher use source files; use a source checkout for these tools rather than relying on a packed CLI.

## Node: validate before export

```ts
import { writeFileSync } from 'node:fs';
import { loadPackage, validate, exportPdf } from 'galley/node';

const { pkg, diagnostics } = loadPackage('examples/invoice-nekrolog');
const options = { profile: 'pdf' };
const report = validate(pkg, options, diagnostics);
if (!report.ok) {
  throw new Error(JSON.stringify(report.diagnostics));
}
const result = exportPdf(pkg, options);
if (result.diagnostics.errors.length) {
  throw new Error(JSON.stringify(result.diagnostics.errors));
}
writeFileSync('invoice.pdf', result.bytes);
```

Run this with the SDK installed and the package directory accessible. In production, avoid logging diagnostic messages containing private data.

## Browser or worker: load bytes

```ts
import { loadPackageFromBytes, validate, exportSvg, exportPdf } from 'galley';

export function renderDocument(bytes: Uint8Array) {
  const { pkg, diagnostics } = loadPackageFromBytes(bytes);
  const options = { locale: 'pl' };
  const report = validate(pkg, options, diagnostics);
  if (!report.ok) return { ok: false as const, diagnostics: report.diagnostics };

  const preview = exportSvg(pkg, options);
  const pdf = exportPdf(pkg, options);
  const errors = [...preview.diagnostics.errors, ...pdf.diagnostics.errors];
  if (errors.length) return { ok: false as const, diagnostics: errors };

  return {
    ok: true as const,
    pages: preview.pages,
    pdf: pdf.bytes,
  };
}
```

The host application fetches or reads the package bytes; the renderer itself does not fetch linked assets. You can pass data overrides via layout/render options. Data overrides merge with package data, so explicitly account for defaults; a template intended for real records must never accidentally retain fictional values.

## Semantic edits

```ts
import { inspect, applyTransaction } from 'galley';

export function changeNumber(pkg: Parameters<typeof inspect>[0]) {
  const summary = inspect(pkg);
  return applyTransaction(pkg, {
    baseRevision: summary.revision,
    mode: 'data',
    requireNoNewErrors: true,
    ops: [{ op: 'set_field', path: 'document.number', value: 'INV-0007' }],
  });
}
```

The transaction operates on a copy and returns the new package, revision, forward patch, inverse patch and validation information. Persist the result only when intended. Asset undo additionally needs previous asset bytes.

## Production integration checklist

- Pin the engine and template version, and verify package hashes.
- Validate load, structure, data and layout before final export.
- Limit CPU, memory, execution time and input size when processing untrusted files.
- Keep secrets, authorization and business rules outside templates.
- Store exact original PDF bytes for issued documents; deterministic reproduction is an additional check, not a substitute.
- Preserve diagnostics by code and target without leaking document values.

The authoritative API is [src/index.ts](../src/index.ts) and [src/node.ts](../src/node.ts). See the [security model](../SECURITY_MODEL.md) for residual risks.
