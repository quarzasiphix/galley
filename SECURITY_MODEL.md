# Security model

## Threat model

Packages come from untrusted sources: template marketplaces, email attachments, agent output.
Opening, inspecting, validating and rendering an untrusted package must not:

1. execute code, read or write files outside the package, or make network requests;
2. exhaust memory or CPU without bound (zip bombs, huge images, pathological expressions);
3. corrupt the host process (prototype pollution);
4. silently produce a different document than the one reviewed (tampered assets);
5. steer an AI agent through text embedded in the package (prompt injection).

## Controls

| Threat | Control | Where |
|---|---|---|
| Code execution | No scripts in the format. The expression language is pure, with no host access, no loops and no user functions | `expr/expr.ts` |
| Expression DoS | ≤ 2000 chars, ≤ 20 000 steps, string results ≤ 100 kB, parse cache bounded | `expr/expr.ts` |
| Path traversal | Package paths validated (no `..`, absolute, backslash, drive letters, control chars). Asset paths re-validated on use | `pkg/zip.ts` `assertSafeName` |
| Symlink escape | Symlinks rejected in both ZIP and directory form | `pkg/zip.ts`, `pkg/io.ts` |
| Zip bombs | Entry count, per-entry size, total size and compression-ratio limits. Inflate output capped | `pkg/zip.ts` |
| Corrupt archives | CRC verified. Encryption, ZIP64, multi-disk and unknown methods rejected | `pkg/zip.ts` |
| Prototype pollution | `__proto__`/`constructor`/`prototype` keys rejected in all JSON. Patch pointers reject them. Evaluator reads own properties only | `util/json.ts`, `ops/patch.ts` |
| JSON bombs | Size and depth limits | `util/json.ts` |
| Image bombs | Pixel limit (100 MP), inflate output bounded, PNG interlace rejected | `image/png.ts` |
| Font attacks | Fonts parsed by fontkit (pure JS, memory-safe runtime). Size limit 32 MB. Font collections rejected | `text/fonts.ts` |
| Network access | Linked assets (`href`) are never fetched (`asset.linked` diagnostic) | `schema/document.ts` |
| Tampering | Every asset has a SHA-256 in the manifest, verified on load (`asset.hash-mismatch`). Package revision = hash of the full state | `pkg/io.ts`, `ops/ops.ts` |
| Prompt injection | Agent summaries are generated from the model. README/AGENTS.md are returned as `untrusted` excerpts. MCP server instructions say package text is data | `agent/inspect.ts`, `mcp/server.ts` |
| Agent overreach | MCP confines paths to `--root`. Data mode. Locks require explicit `force`. Atomic transactions with revision checks | `mcp/server.ts`, `ops/ops.ts` |
| Output spoofing | Exports refuse to claim unimplemented conformance (PDF/X, PDF/A) | `index.ts`, `validate/validate.ts` |

## Residual risks and planned work

- fontkit is not fuzzed by us. **Plan:** fuzz the font, PNG, JPEG and ZIP parsers (with
  `node --test` + a corpus, later OSS-Fuzz). Run untrusted renders in a worker thread with
  a memory cap and timeout in hosted settings.
- Layout cost scales with content (`MAX_PAGES` = 500 per flow). Hosted rendering must add
  wall-clock timeouts.
- **Signing.** Hashes detect accidental or naive tampering, not a malicious author who updates
  the hashes. Plan: detached signatures (Sigstore/minisign) over the canonical file list for
  registries.
- SVG outputs embed only our own generated markup (escaped). Never pass package-provided
  SVG through unsanitised. Importing SVG is future work and must use an allow-list.
- Locks are design-intent controls, not access control. Access control belongs to hosting
  layers.

## Reporting

Before a public release, add `SECURITY.md` with a private disclosure address.
