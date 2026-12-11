# invoice.nekrolog (v1.0.0)

Funeral-home invoice in the visual identity of the Nekrolog klepsydra ("Złota róża"): white paper,
near-black serif type, antique-gold rules (`brand.accent`, default `#A47C32`), champagne section heads
(`#F5E9D1`) and the klepsydra's centred fleuron divider, drawn as vector paths. No religious imagery or
illustrations: the decoration frames the financial content and never competes with it.

Layout: letterhead (logo, trading name unless `brand.hideName`, "Zakład pogrzebowy", optional tagline,
website and phone), divider, centred title between gold rules, metadata strip (number, issue, sale and due
dates, place), framed seller/buyer panels, "Faktura dotyczy", itemised table with descriptions (rows split
across pages, header repeats), before/after tables for corrections, VAT summary, payment panel beside the
totals (gross on champagne in a gold frame, amount due in brass), amount in words, KSeF block, notes,
running head and folio on every page, divider and contact footer.

Contract: `schema.json` ("invoice presentation v1", plus optional `brand.hideName` and `brand.email`).
**Every value is final and formatted by the issuing system.** The template prints strings; it never adds,
rounds or chooses a VAT rate. Hidden parts are driven by data (`showVat`, empty arrays, missing optional
fields), never by settings that could remove mandatory content.

Consumers inject the logo and the KSeF QR code as package assets (PNG/JPEG) and pass their ids in
`brand.logoAsset` / `ksef.qrAsset`.

Uses table `frame` and `columnRule` (Galley 0.3.0).

Fonts: Noto Serif and Cormorant Garamond SemiBold (both OFL-1.1). All data is fictional.
