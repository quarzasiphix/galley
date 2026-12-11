# Quickstart

Galley 0.3.0 is a reference implementation of the draft Galley Package Format 0.1. You can try it from a source checkout today; the SDK is buildable but the repository does not yet publish an npm package.

## Requirements

- Node.js 24 or newer
- pnpm (the repository pins its version in package.json)
- Git

Run the following from the repository root:

```sh
git clone https://github.com/quarzasiphix/galley.git
cd galley
pnpm install --frozen-lockfile
node bin/galley.mjs help
```

If the repository is private, GitHub access is required.

## 1. Render an example

```sh
node bin/galley.mjs inspect examples/invoice-nekrolog --json
node bin/galley.mjs validate examples/invoice-nekrolog --profile pdf
node bin/galley.mjs render examples/invoice-nekrolog --out out/nekrolog
node bin/galley.mjs export examples/invoice-nekrolog --profile pdf --out out/nekrolog.pdf
```

Open the SVG files in a browser and the PDF in a PDF viewer. These examples use fictional invoice data. No accounting or tax calculation is performed by the Nekrolog template.

## 2. Create a personalized copy

```sh
node bin/galley.mjs init out/my-invoice --from examples/invoice-nekrolog
node bin/galley.mjs inspect out/my-invoice --json
node bin/galley.mjs set out/my-invoice --field document.number --value INV-0007
node bin/galley.mjs validate out/my-invoice --profile pdf
node bin/galley.mjs export out/my-invoice --profile pdf --out out/my-invoice.pdf
```

Inspect the schema before editing other fields. This example only changes the document number. A business application must supply all real invoice values, including consistently computed totals.

## 3. Edit the design separately from the data

Create an operations file named out/edit.json:

```json
[
  {
    "op": "set_field",
    "path": "document.number",
    "value": "INV-0008"
  }
]
```

```sh
node bin/galley.mjs apply out/my-invoice out/edit.json --mode data --strict --out out/my-invoice-v2
node bin/galley.mjs diff out/my-invoice out/my-invoice-v2
node bin/galley.mjs validate out/my-invoice-v2 --profile pdf --json
```

Data mode limits editing to fields and translations. Design mode supports semantic operations such as move, resize and set_style. Use the revision returned by inspect with --base to protect against concurrent changes. The --strict option rejects newly introduced validation errors; it does not guarantee that the input had no existing errors.

## 4. Share a portable package

```sh
node bin/galley.mjs pack out/my-invoice-v2 out/my-invoice.galley
node bin/galley.mjs inspect out/my-invoice.galley
node bin/galley.mjs unpack out/my-invoice.galley out/unpacked-invoice
```

A .galley file is a ZIP-based source package, not a PDF. Keep the source if you want to edit the document later. Keep the exact exported PDF bytes if it is an issued or archival document.

## Where to go next

- [Authoring guide](AUTHORING.md)
- [SDK integration](SDK.md)
- [AI agent integration](AI_AGENTS.md)
- [CLI reference](CLI.md)
- [Format specification](../FORMAT_SPECIFICATION.md)
