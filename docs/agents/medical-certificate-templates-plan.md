# Bilingual medical rest recommendation templates

This implements the Owner-approved plan dated 2026-11-30. It extends the existing medical rest recommendation without creating or implying an official statutory sick-leave flow.

## Catalog

- Country is resolved from the clinic's organization record. Initial entries cover Egypt and Saudi Arabia.
- Each country offers a standard layout and a concise patient-copy layout for `medical_rest_recommendation`.
- The Owner reviews purpose, required fields and country-specific use notes, then selects the clinic's template. Selection changes are audited.
- Both layouts show patient details, inclusive recommendation period and treating clinician details, with English and Arabic side by side on one A4 page. The fixed bilingual non-statutory disclaimer remains present.
- Unsupported countries cannot issue the recommendation until a reviewed catalog entry exists.

## Immutability and legal boundaries

The selected template's metadata, bilingual wording and disclaimer are snapshotted with each issued document. Reprints use that snapshot even after the clinic changes its selection. The PDF omits diagnosis, procedures and national ID. Egypt guidance notes that applicable rules refer to designated treatment facilities; Saudi guidance identifies Sehhaty as the regular sick-leave route. Neither catalog entry presents an ordinary clinic template as statutory leave or proof of authority.

## Verification

Focused API coverage exercises Egypt and Saudi selection, owner-only changes, country mismatch, audit records, issuance snapshots and reprint stability. Client coverage exercises template inspection and selection; PDF coverage checks both languages and the three required sections.
