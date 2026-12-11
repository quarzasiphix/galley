# CLI reference

Run commands from a source checkout using node bin/galley.mjs followed by the command. The CLI works with package directories and .galley archives.

| Command | Purpose |
| --- | --- |
| inspect PACKAGE --json | Inspect fields, nodes, locks, assets and revision |
| validate PACKAGE --json --profile PROFILE | Validate structure, data, layout and output |
| render PACKAGE --out DIRECTORY | Generate SVG previews, one per page |
| export PACKAGE --out FILE --profile PROFILE | Validate and export PDF or SVG |
| set PACKAGE --field PATH --value VALUE --out PACKAGE | Change one input field |
| apply PACKAGE OPS.json --mode data --strict --out PACKAGE | Apply a transaction |
| diff OLD NEW --json | Compare packages |
| test PACKAGE | Execute package regression tests |
| batch PACKAGE --data ROWS.json --out DIRECTORY | Generate PDFs from JSON or JSONL input rows |
| pack DIRECTORY OUTPUT.galley | Create an archive |
| unpack INPUT.galley DIRECTORY | Extract into a new directory |
| fmt PACKAGE --rehash | Normalize JSON and optionally update asset hashes |
| init DIRECTORY --from TEMPLATE | Instantiate a package |
| mcp --root DIRECTORY | Start the local stdio MCP server |

All commands and flags can be checked with node bin/galley.mjs help. Export profile names are package-specific: inspect manifest.exports before using one.

## Exit codes and validation

The CLI uses 0 for success, 1 for validation or test failures, and 2 for usage or fatal errors. Note that render writes previews and reports layout errors but currently returns 0 even when it reports errors. Do not use preview exit status alone as a production validity gate. Run validate explicitly.

The export command validates before writing unless forced. Avoid --force for production or issued documents. For apply, --strict rejects newly introduced errors, while --base REVISION checks optimistic concurrency. Always validate the final package even after a strict edit.

## Working copies

Use --out on set and apply when experimenting: without it, these commands update the source package. Use diff to review changes before replacing an original. Unpack refuses an already existing destination directory.

## Batch data

Supply a JSON array or newline-delimited JSON objects. Each row is a data override, not a full document definition. An optional $name field supplies an output basename; use unique names to avoid collisions. Batch validates each row and reports failures.

## Machine-readable results

Use inspect --json, validate --json and diff --json for automation. Diagnostic codes and targets are better integration keys than human-readable messages.

See [Quickstart](QUICKSTART.md) and [AI agent integration](AI_AGENTS.md).
