# Vision

> Working title: **Galley** (from the galley proof: the typeset draft checked before printing).
> The name is provisional; check trademarks before any public launch.

## The one-sentence version

Galley is an open, text-based **source format** for graphical documents, plus a reference
**compiler** that turns that source into PDF, SVG and other outputs, designed so that people,
programs and AI agents all edit the same model.

## The problem, restated

Software has a stable loop: source files → version control → build → test → release. Graphic
documents do not. Their "source" is usually one of:

- a **final format** (PDF, PNG). These are good for distribution but semantically lossy: a PDF knows where glyphs go, not that they are "the deceased's name";
- a **proprietary editor file** (INDD, AI, PSD, .fig). These are rich, but you can only open them with one vendor's software, and they are opaque to diff, review and automation;
- **code** (LaTeX, Typst, HTML/CSS). Programs and diffs handle these well, but designers cannot edit them visually, and they are hard to modify safely from outside (they are Turing-complete).

None of them serves all three audiences, and none treats AI agents as first-class editors.

## Core beliefs

1. **A PDF is a compiled artifact.** Store and version the source; regenerate outputs.
2. **One canonical model.** The JSON model in a package is the only source of truth. SVG,
   PDF and editor views are projections of it and are never written back as source.
3. **Declarative, not executable.** A document must render correctly with no scripts. Logic
   is limited to a small, pure expression language. This makes untrusted documents safe to
   open and makes agent edits analyzable.
4. **Stable identity.** Every element has a stable id, so edits, diffs, comments, locks and
   agent operations refer to *things*, not array positions or coordinates.
5. **Templates are packages with typed inputs.** A template exposes a data schema. Filling a
   template is a data operation that is validated before anything renders.
6. **Validation is a compiler pass.** Overflowing text, missing glyphs, low-resolution
   images and missing bleed are build errors with stable codes, not surprises at the print shop.
7. **Honesty about print.** We only claim what we implement and verify. "Looks right on
   screen" and "is a compliant PDF/X-4 file" are different claims.
8. **Local-first.** Everything works offline, without accounts. Hosted services are optional.

## What Galley is not

- Not a Canva/Figma competitor. A visual editor is planned, but only as one client of the format.
- Not a replacement for Typst/LaTeX in long-form typesetting. Galley targets **designed
  documents**: certificates, announcements, invoices, labels, posters and forms. In these,
  positioned design and data binding matter more than book-grade typesetting.
- Not a universal converter. Imports from PDF/PSD/INDD will always be lossy.

## Who benefits first

- **Application developers** who need document generation (invoices, certificates, funeral
  announcements, pedigrees) without building a PDF engine and an editor themselves.
- **AI agents** that must fill, translate, adapt or check documents and need a model they can
  inspect and change through validated operations.
- **Designers** who want their templates reviewed, versioned and safely reused.

## Standalone value, even if it never becomes a standard

The reference toolchain is useful on its own: a deterministic, dependency-light
template → PDF pipeline, with validation and an MCP server. Becoming a standard is an option
that this design keeps open. It is not a requirement for the project to be worth doing.
