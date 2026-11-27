# Funeral announcement (klepsydra) — Galley example

A5 landscape, 3 mm bleed, 8 mm safe area. All sample data is fictional.

Fill it by editing `data.json` (validated by `schema.json`), or:

    galley set examples/funeral-announcement --field deceased.fullName --value "Anna Przykładowa"
    galley validate examples/funeral-announcement --profile print
    galley export examples/funeral-announcement --profile print --out out/klepsydra.pdf

Grammar handled by the template: verb agreement (`zmarł` / `zmarła` from `deceased.gender`) and
the plural of the age (`1 rok`, `2 lata`, `5 lat`, `22 lata`) via the `plural` filter (CLDR rules).
Themes: `silver` (`galley apply ... [{"op":"apply_theme","theme":"silver"}]`).
