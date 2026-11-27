# Business and adoption strategy

## Three things, kept separate

1. **The open specification**: the format, expression language, ops vocabulary and diagnostic codes. Licensed openly (CC BY 4.0 for text, Apache-2.0 for schemas).
2. **The reference implementation**: this repository (Apache-2.0: permissive, patent grant, enterprise-friendly).
3. **Commercial services**: optional and built on 1 and 2 without forking them.

A format only becomes a standard if nobody has to trust a single vendor. So the spec and the
reference engine must stay fully usable offline, without an account. That also has to be
credible: governance must allow outside implementers to influence the spec.

## Competitive landscape (by category)

| Category | Examples | Their strength | Our angle |
|---|---|---|---|
| Design tools with APIs | Figma, Canva, Penpot | Huge user bases, editors, now MCP servers | Open portable source, print pipeline, typed templates, local-first |
| Document generation APIs | Docmosis, Carbone, PDFMonkey, DocRaptor, Adobe Document Generation | Mature SaaS for business documents | Open format, no lock-in, deterministic output, agent-native, self-hostable |
| Typesetting languages | Typst, LaTeX | Typographic quality, developer love | Visual + agent editability, declarative safety, positioned design |
| HTML→PDF | Prince, WeasyPrint, Paged.js, headless Chrome | Web skills reuse | Determinism, print boxes, no browser, editable by non-developers |
| Print-shop web-to-print | Many proprietary editors | Integrated ordering | Open templates that can work with any shop |

## Adoption barriers (realistic)

1. **Cold start**: a format without templates or an editor is a hard sell to designers.
   *Mitigation:* target developers and agents first, where the CLI/SDK/MCP already deliver value. Ship high-quality templates for real verticals (invoices, certificates, funeral notices).
2. **Typographic quality bar**: designers judge by text. *Mitigation:* HarfBuzz, hyphenation and good defaults before courting designers.
3. **Print trust**: shops trust PDF/X and Acrobat preflight. *Mitigation:* never over-claim.
   Ship verified PDF/X-4, and partner with a few shops early.
4. **Incumbent gravity** (Figma/Canva adding AI). *Mitigation:* be the neutral layer they
   could export to, through import/export adapters, not a head-on competitor.
5. **Standards fatigue**: "another format". *Mitigation:* reuse standards wherever possible
   (JSON Schema, DTCG, JSON Patch, MCP, ZIP, PDF). The novelty is only in the combination.

## Revenue options (in likely order)

1. **Vertical products using the engine** (immediate): funeral announcements, invoices and
   certificates inside existing apps. This validates the engine with paying users and keeps the core honest.
2. **Hosted rendering and generation API**: high-volume batch rendering, queues, webhooks, audit logs and a guaranteed pinned environment ("render exactly as approved").
3. **Embedded white-label editor**: per-seat or per-MAU licensing for SaaS vendors. The editor
   can be open-core (basic editor open, advanced collaboration and enterprise features commercial).
4. **Template marketplace and private registries**: revenue share, plus enterprise private registries with SSO, signing and approval workflows.
5. **Print integrations**: preflight + order routing to partner print shops (commission).
6. **Enterprise support**: SLAs, LTS engine versions, compliance packs (PDF/UA, PDF/A).

## Governance

- Start: BDFL-style maintainers, public RFC process for spec changes (`rfcs/`), DCO sign-off.
- When there is real outside adoption, move the **spec** to a neutral home (e.g. a foundation or a W3C Community Group),
  keeping the reference implementation in a foundation-hosted repo.
- Trademark the name so that "Galley-compatible" requires passing the conformance suite.

## Value without becoming a standard

Even with zero outside adoption, the engine is a reproducible, testable, agent-operable
document generator for our own products. It replaces per-app PDF code and ad hoc canvas
renderers. That alone justifies the investment.
