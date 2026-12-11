# Authoring Galley documents

Galley separates document structure, input data and compiled output. Start from a working example rather than a blank package when learning the format.

## Source anatomy

| File | Responsibility |
| --- | --- |
| manifest.json | Identity, version, asset paths and hashes, licences, export profiles |
| document.json | Physical pages, fixed elements, flow blocks, styles, fonts and components |
| schema.json | Typed input fields and constraints (a supported JSON Schema subset) |
| data.json | Current or sample field values |
| tokens.json | Shared design tokens |
| themes/ | Token overrides |
| locales/ | Translated strings |
| fonts/ and assets/ | Local binary resources declared in the manifest |
| tests/*.test.json | Regression cases and expected diagnostics |

Only manifest.json and document.json are required. See the [normative format draft](../FORMAT_SPECIFICATION.md) for exact syntax and constraints.

## Design for the document's shape

Use fixed positioning for certificates, notices and precise letterheads. Use flow content for invoices and tables that can grow across pages. Both can coexist in the same page model.

Give nodes stable, meaningful IDs. Use styles for recurring typography. Bind variable content with the pure expression language, instead of generating new layout code for every customer or record.

A typical fixed text node inside a page might look like this:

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

This fragment assumes millimetre units, a defined body style, and a document.number input. It is not a standalone package.

## Use assets deliberately

Bundle fonts and images as local resources. Declare their paths, media types, hashes and licensing metadata in manifest.assets. The engine does not fetch linked assets from the network. Use only fonts and images you have permission to redistribute.

## Handle variable content

- Prefer flow blocks and auto-height text where content can grow.
- Reserve space for the longest expected names and addresses.
- Use bounded shrink-to-fit only where appropriate, with a readable minimum font size.
- Keep decorative elements from colliding with dynamic content.
- Exercise empty optional fields, long descriptions, multiple pages and all supported locales.

Do not use clipping to hide mandatory information. A text.overflow diagnostic is a defect to investigate, not an instruction to disable validation.

## Data belongs to the calling application

A template can format or display values using Galley's expressions and locale facilities. In financial, contractual or regulated workflows, the caller remains responsible for the meaning, validity and authorization of the data. In the Elegant and Nekrolog examples, the caller provides precomputed, formatted invoice amounts.

## Regression tests

A package can include tests/default.test.json:

```json
{
  "description": "Default data renders without errors",
  "locale": "pl",
  "data": {},
  "expect": {
    "maxErrors": 0
  }
}
```

Run it with node bin/galley.mjs test followed by the package path. Cases can override data, check page counts, and require or forbid diagnostic codes. Scene snapshots are supported; review changes before updating them.

## Release a reusable template

Validate the default data and every supported fixture. Review actual SVG and PDF output. Pack the source, record its hash and pin the engine version for reproducibility. Publish changes as a new template version rather than overwriting a version used to issue documents.

See [the specification](../FORMAT_SPECIFICATION.md), [rendering strategy](../RENDERING_STRATEGY.md) and [security model](../SECURITY_MODEL.md).
