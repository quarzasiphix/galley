# invoice.elegant (v1.0.0)

Classic serif invoice with a restrained gold accent (`brand.accent`, default `#9A7B3A`): logo letterhead,
document header, seller/buyer, subject ("Faktura dotyczy"), itemised table with descriptions (rows split
across pages), VAT summary, framed totals, payment and KSeF block, footer contact line.

Contract: `schema.json` ("invoice presentation v1"). **Every value is final and formatted by the issuing
system.** The template prints strings; it never adds, rounds or chooses a VAT rate. Hidden parts are driven
by data (`showVat`, empty arrays, missing optional fields), not by settings that could remove mandatory
content.

Consumers inject the logo and the KSeF QR code as package assets (PNG/JPEG) and pass their ids in
`brand.logoAsset` / `ksef.qrAsset`.

Fonts: Noto Serif (OFL-1.1). All data is fictional.
