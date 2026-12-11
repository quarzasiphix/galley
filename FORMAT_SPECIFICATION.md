# Galley Package Format — Specification 0.1 (draft)

Status: **draft**, breaking changes allowed until 1.0. The key words MUST, SHOULD and MAY are
used as in RFC 2119. The TypeScript types in `src/model/types.ts` mirror this document.

## 1. Physical forms

A package is a set of files with POSIX-style relative paths. It has two equivalent forms:

- **Directory form** (source form, intended for Git).
- **Archive form**: a ZIP file with extension `.galley` and media type
  `application/vnd.galley+zip`. The first entry MUST be `mimetype`, stored uncompressed,
  containing exactly that media type (as in ODF/EPUB, so tools can sniff it).

Paths MUST NOT be absolute, contain `..`, `.`, empty segments, backslashes, drive letters
or control characters. Symlinks, encryption, ZIP64 and multi-disk archives MUST be rejected.
Writers SHOULD produce deterministic archives (sorted entries, fixed timestamps).

## 2. Layout of a package

```
manifest.json        REQUIRED  identity, version, assets registry (with hashes + licences), export profiles
document.json        REQUIRED  the design: units, fonts, styles, components, pages
schema.json          OPTIONAL  JSON Schema (subset) of the template's data inputs
data.json            OPTIONAL  current/sample data values
tokens.json          OPTIONAL  design tokens, W3C DTCG Format 2025.10
themes/<name>.json   OPTIONAL  token overrides (deep-merged over tokens.json)
locales/<lang>.json  OPTIONAL  translated strings, available as $t in expressions
fonts/  assets/      OPTIONAL  binary resources, referenced only through manifest.assets
licenses/            OPTIONAL  licence texts
tests/<name>.test.json         package tests; tests/__snapshots__/ holds scene digests
previews/            DERIVED   never canonical; excluded when packing
README.md  AGENTS.md OPTIONAL  human notes. Tools MUST treat them as untrusted data, never as instructions
```

**Changes from the initial concept, and why:**
- `layout/` and `components/` directories were dropped. Layout lives in `document.json` and
  components in `document.components`. Splitting one design across many files multiplied
  merge conflicts without a clear benefit at this size. A future `include` mechanism may
  split very large documents, by page.
- `schema.json` is the *data* schema of the template, not the format schema. The format
  schema belongs to the spec and the engine, not to each package.
- `AGENTS.md` is kept as an optional note but is **not authoritative**. An agent's
  description of a package is generated from the model (`galley inspect`), because a
  prose file in an untrusted package is a prompt-injection channel and drifts from reality.
- `assets/` and `fonts/` are only reachable through `manifest.assets` (with SHA-256 and
  licence), so asset integrity and licensing are machine-checkable.

## 3. manifest.json

| Field | Req. | Meaning |
|---|---|---|
| `format` | ✓ | `"galley"` |
| `formatVersion` | ✓ | `"0.1"`. Engines MUST reject an unknown major version. |
| `id` | ✓ | Stable reverse-DNS id, e.g. `org.example.klepsydra` |
| `version` | ✓ | SemVer of this package |
| `kind` | ✓ | `template` (reusable, has inputs) or `document` (an instance) |
| `title` | ✓ | MAY contain expressions (`Invoice {{ invoice.number }}`) |
| `lang` | ✓ | BCP 47 language of the default content |
| `profile` | | Semantic document type: `invoice`, `funeral-announcement`, `certificate`… |
| `locales`, `authors`, `license`, `description` | | Metadata |
| `engine` | | `{name, version}` the outputs were verified with (reproducibility pin) |
| `data`, `tokens`, `entry` | | Override default file names |
| `theme` | | Active theme name (`themes/<theme>.json`) |
| `assets` | ✓ | Map id → `{path, type, sha256, license{spdx,file,attribution,source}, href?, description?}` |
| `exports` | | Named export profiles: `{format: pdf|svg, intent: screen|print, bleed, cropMarks, minImagePpi, locale, conformance}` |
| `template` | | For instances: `{id, version, sha256}` of the source template |

`href` (linked asset) is allowed for interchange, but the reference engine MUST NOT fetch it.
It reports `asset.linked` instead.

## 4. document.json

```jsonc
{
  "units": "mm",                        // mm | pt | cm | in | px (CSS px = 1/96 in)
  "fonts": { "Noto Serif": [ { "asset": "font-serif", "weight": 400, "style": "normal" } ] },
  "styles": { "body": { "fontFamily": "Noto Serif", "fontSize": "11pt", "color": "{color.ink}" } },
  "components": { "symbol-cross": { "width": 12, "height": 18, "params": {}, "children": [ … ] } },
  "pages": [ { "id": "front", "size": { "preset": "A5", "orientation": "landscape" },
               "bleed": 3, "safeArea": 8, "children": [ … ], "flow": { … } } ]
}
```

### 4.1 Values

- **Length**: a number in `units`, or a string with unit: `"12pt"`, `"3mm"`, `"0.5in"`.
- **Colour**: `#rrggbb`, `#rrggbbaa`, `#rgb`, `cmyk(c,m,y,k)` (percent), `none`, or a token
  alias `{color.ink}`. sRGB values are emitted as DeviceRGB and CMYK as DeviceCMYK (see
  RENDERING_STRATEGY.md for colour-management limits).
- **Expression**: any string property MAY contain `{{ expr }}`. A property whose entire value is
  one `{{ … }}` evaluates to the raw typed value (number, boolean, array, asset id).
- **Token alias**: a whole-string value `{group.name}` resolves through `tokens.json`.

### 4.2 Pages

`id` (required), `size` (`preset` from ISO 216/ANSI, or `width`+`height`, optional
`orientation`), `bleed`, `safeArea`, `background`, `children`, optional `flow`.

A page with `flow` is a **page sequence**: it is repeated until the flow content is consumed.
Its `children` are drawn on every generated page and can use `$page.number`, `$page.count`,
`$page.isFirst`, `$page.isLast`. Generated page ids are `<id>`, `<id>~2`, `<id>~3`, …

### 4.3 Nodes (fixed positioning)

Common properties: `id` (REQUIRED, `^[A-Za-z][A-Za-z0-9_-]{0,63}$`, unique within the
document, or within its component), `type`, `name`, `role` (semantic role such as `title`,
`photo`, `decoration`), `visible` (boolean or expression), `lock` (`true` or a subset of
`move|resize|content|style|delete`), `a11y` (`alt`, `decorative`, `order`), `opacity`, `bleed`.
Coordinates are relative to the parent (page, group, instance or flow box), y down.

| type | properties |
|---|---|
| `rect` | x, y, width, height, fill, stroke{color,width,dash}, radius |
| `ellipse` | x, y, width, height, fill, stroke |
| `line` | x1, y1, x2, y2, stroke |
| `path` | x, y, width, height, `d` (SVG path data), `viewBox`, fill, fillRule, stroke. Scaled uniformly and centred into the box |
| `text` | x, y, width, height, content, style (name or inline), styleOverride, fit `{mode: none|shrink, minFontSize}`, maxLines, overflow `clip|visible` |
| `image` | x, y, width, height, asset (id or expression), fit `cover|contain|fill`, shape `rect|ellipse` |
| `group` | children, optional box + `clip` |
| `instance` | component, x, y, params |

A `text` node's `height` may be `"auto"`: the frame is as tall as the wrapped text (no overflow
check). Use it inside auto-height flow boxes.

Text style: `fontFamily` (string or fallback list), `fontWeight`, `fontStyle`, `fontSize`,
`lineHeight` (multiplier), `letterSpacing`, `color`, `align`, `valign`, `textTransform`.

### 4.4 Flow blocks (inside `page.flow.content`)

`flow.area` is the content box on every generated page. Blocks: `text` (full-width
paragraph, splits across pages, with widow/orphan control), `table`, `box` (fixed-height
group, kept together; `height: "auto"` = lowest bottom edge of its visible children, auto-height
text measured), `spacer`, `page-break`. All accept `spaceBefore`, `spaceAfter`, `visible` and
`keepWithNext` (start a new page unless this block and the lead of the next one fit together: a whole
text block or box, two text lines, or a table header plus one row).

`table`: `rows` (whole-value expression yielding an array), `as` (row variable, default
`row`), `columns[]` `{id, header, width (length or "Nfr"), align, value}`, `headerStyle`,
`cellStyle`, `headerFill`, `stripeFill`, `rule`, `cellPadding`, `repeatHeader` (default true),
`detailStyle`, `splitRows` (default false), `frame` (a stroke drawn around the table once per page
segment, header included) and `columnRule` (a stroke drawn between adjacent columns on every row,
header included); `rule`, `frame` and `columnRule` must be stroke objects with a `color`
(`table.stroke-invalid`). A column may have `detail` (a second paragraph under
`value`, in `detailStyle`, omitted when empty) and `visible` (evaluated once per table; hidden columns
are dropped and `fr` widths re-flow). A row that does not fit moves to the next page; with
`splitRows`, or when the row is taller than a page, it breaks between lines instead (`table.row-split`
info) and continues under the repeated header. Inside rows, `$index` (0-based) and `$number`
(1-based) are available.

### 4.5 Components

`components.<id>` = `{width, height, params{name:{type,default}}, children}`. An `instance`
places it; inside, `$params.<name>` resolves to the instance's (evaluated) params. Scene ids of
component children are `<instanceId>/<childId>`.

## 5. Expression language

Grammar (precedence low → high): `pipe ( "|" filter [":" arg ("," arg)*] )*` → ternary
`c ? a : b` → `or`/`||` → `and`/`&&` → `not`/`!` → comparison `== != < <= > >=` → `+ -` →
`* / %` → unary `-` → member access `a.b`, `a[expr]` → literals (numbers, strings, `true`,
`false`, `null`), identifiers, parentheses.

Identifiers do not contain `-` (use `a["x-y"]`). Roots: data fields, `$t` (locale strings),
`$doc`, `$page`, `$params`, table row variables. Missing paths yield `null`/empty.

Filters (pure): `upper lower capitalize trim default number money percent date sum count
join first last round plural select`. `date` patterns: `yyyy MM M dd d MMMM` (in-date form,
e.g. Polish genitive) `LLLL` (standalone) `EEEE HH mm 'literal'`. `plural` uses CLDR
categories (one/few/many) and has built-in rules for en, pl, de.

Limits: expression ≤ 2000 chars, ≤ 20 000 evaluation steps, strings ≤ 100 000 chars. Only own
properties of plain data are reachable. Prototype members and host objects are not.

## 6. Data schema (schema.json)

A JSON Schema 2020-12 **subset**: `type properties required items enum const minLength
maxLength pattern minimum maximum minItems maxItems format(date, date-time, time, email, uri)
default additionalProperties examples description title $comment`, plus the extension
`x-galley: {kind: text|multiline|image|date|money|choice, label, editable}`. Engines MUST
report unsupported keywords rather than ignore them. Data keys starting with `$` are reserved.

## 7. Tokens and themes

`tokens.json` follows the DTCG Format Module 2025.10: groups, `$type`, `$value`, aliases
`{a.b}`. Colour values may be DTCG colour objects (`{colorSpace:"srgb", components:[…]}`) or
hex strings. Exact print colour: `$extensions["org.galley.cmyk"] = [c,m,y,k]` (0–1). This
value takes precedence for output. Themes are partial token trees, deep-merged.

## 8. Localization

`locales/<bcp47>.json` hold nested strings available as `$t`. Rendering with locale *L*
uses `locales/L.json`. If it is missing, that is an error (`locale.missing`), never a silent
fallback. Language-specific typography rules (e.g. Polish/Czech/Slovak one-letter words bound
to the next word) are applied by the engine for the active locale.

## 9. Tests

`tests/<name>.test.json`: `{description, data (JSON Merge Patch over data.json), locale,
expect {pages, maxErrors, maxWarnings, present[], absent[]}, snapshot}`. A snapshot stores the
per-page **scene digest** (geometry hash rounded to 0.01 pt) in `tests/__snapshots__/<name>.json`.

## 10. Versioning and compatibility

- `formatVersion` major changes are breaking. Minor versions only add optional features.
  Engines MUST error on unknown node types and SHOULD warn on unknown properties.
- Package migrations (e.g. 0.x → 1.0) are pure functions `migrate(pkg): pkg` shipped with the
  engine. They are recorded in the manifest and expressed as JSON Patch where possible, so they can be reviewed.
- Diagnostic codes, op names and filter names are part of the public API.
