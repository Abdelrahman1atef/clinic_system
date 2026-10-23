# Research: Dermatology module (038)

Decisions for the plan. Clinical decisions were checked online on 2026-10-23 (sources at the end); code decisions come
from the code survey of the existing seams (R7 onwards).

## R1 — Which specialty

- **Decision**: dermatology, provisional, shipped as *beta*.
- **Rationale**: PRODUCT_VISION §7.3 scores qualified requests (35 %), core fit (25 %), design partners (20 %), market
  (10 %), risk (10 %). Before the pilot there are no qualified requests or design partners, so only core fit and risk can
  be scored: dermatology reuses documents (photographs), findings, services, plans and billing almost unchanged, carries
  a low regulatory risk compared with ophthalmology devices or paediatric vaccination records, and already sits in the
  registry on the `skin` region with the public site's explorer pointing at it.
- **Alternatives**: ophthalmology (needs structured device measurements — refraction, IOP, visual acuity — and device
  imports); paediatrics (growth charts and vaccination schedules per country — heavier rules, mostly whole-body, little
  reuse of the chart seams). Both stay *requested* in the registry.

## R2 — Body sites

- **Decision**: the British Association of Dermatologists' body-site classification as the stored code (36 codes: scalp,
  face, forehead/temples, eyelid/periocular, eye, nose, cheek, lips/perioral, mouth, tongue, teeth and gingivae, beard
  area, neck, ear, toe, foot/plantar, hand & foot/palmoplantar, hand/palmar, finger/thumb, forearm/wrist, arm, leg/ankle,
  thigh, fingernails, nails/paronychial, toenails, trunk, flexures, genital, penis, vulva, scrotum, perianal/perineal,
  breast/nipple, umbilicus, axilla), plus a side (left / right / midline / none) and a view (front / back), plus the
  marker's position on the view (two fractions 0–1) for an exact place.
- **Rationale**: no published standard fixes a finer count (the ISIC Delphi terminology has 361 hierarchical terms — too
  many to click); the BAD codes are the national UK dermatology list, short enough for a click map and a keyboard list,
  and the marker position gives the precision a fixed list lacks. Sites not drawn on a whole-body outline (eye, mouth,
  tongue, teeth, nails, palmoplantar) are chosen from the list and placed at their nearest drawn area.
- **Alternatives**: free-form pins only (no codes — no reporting by site); ISIC full hierarchy (too fine); a 3D body
  (heavy, out of scope).

## R3 — Warning signs

- **Decision**: flag when the latest observation has any one of A, B, C, E answered yes, D answered yes or a size ≥ 6 mm;
  a separate manual *clinical concern* flag set and cleared by a doctor.
- **Rationale**: guidance and tools treat any single positive ABCDE feature as reason for evaluation; the 6 mm threshold
  stays (the 2004 JAMA review found no support for lowering it and added E); ABCDE misses small, amelanotic and nodular
  melanomas, hence the manual flag ("ugly duckling").
- **Alternatives**: a score threshold (≥ 2 features — misses single evolving lesions); the Glasgow seven-point checklist
  (different questions, harder to capture each visit).

## R4 — Biopsy loop

- **Decision**: a biopsy stays on the follow-up list from *awaiting result* until the result is recorded **and** the
  patient has been told (date and way); overdue (alert) after 14 days without a result; cancelling needs a reason.
- **Rationale**: dermatopathology standards report within 7 days (CMS/CAP measure 440 for BCC/SCC/melanoma) or 80 % in 7
  and 90 % in 10 days (RCPath); 14 days leaves room for transport and still catches lost specimens. Risk-management
  guidance requires tracking from the specimen to the patient's notification and recording how the patient was told.
- **Alternatives**: close on result (loses the notification step — the classic liability gap); a per-clinic turnaround
  setting (later; one fixed value keeps this version simple and testable).

## R5 — Photo consent

- **Decision**: three separate yes/no choices — clinical record, teaching, publication — with date, recorder, optional
  signed copy, withdrawal date; the printed form warns that a published image may not be withdrawable; a photograph needs
  a current clinical-record consent or a recorded verbal consent by the uploader.
- **Rationale**: the Primary Care Dermatology Society's form and NHS trust policies separate health record, teaching and
  publication, and publication needs separate explicit consent; patients ask for separate consent for non-clinical use.
- **Alternatives**: one yes/no consent (cannot express "record only"); blocking photographs without a signed form (stops
  care when the patient agrees verbally — the verbal path records who confirmed it).

## R6 — Where photographs live

- **Decision**: patient documents in the existing `photo` category, uploaded through the documents service, linked to the
  lesion by a module table (`derm_lesion_photos`).
- **Rationale**: the documents module already enforces size, type, privacy, storage drivers, sensitive-read audit, export
  and deletion; its read grant (Owner, Admin, Doctor, Assistant) equals the dermatology read set, so no photograph leaks
  to reception or accounting; no new core category (spec FR-027).
- **Alternatives**: a separate photo store (duplicates storage, export and audit); a new `clinical_photograph` category
  (a core enum change for one specialty).

## R7 — Module, resource and specialty type

- **Decision**: `ModuleSpecialty` gains `'dermatology'`; new module `mod('derm.chart', 'records', 'dermatology',
  ['derm_chart'])`; resource `derm_chart` with actions `read`, `write`, `observe` (§27.5). Module name keys in the server
  locales; the console's mirror type (`admin/src/api/plans.ts`) gains the value; `tests/architecture/modules.test.ts`
  moves to 22 modules and adds "the dermatology modules are exactly `['derm.chart']`".
- **Rationale**: *records* keeps a removed specialty's data readable (spec US6.4); one resource with three actions maps
  the spec's three permission rows without a second resource.
- **Alternatives**: a `derm.photos` second module (nothing to sell separately yet); reusing `dental_chart` (wrong
  specialty gate).

## R8 — Plans, flags and the registry entry (migration data steps)

- **Decision**: migration `20261023120000_dermatology_module` carries the data steps: (1) `derm_chart` permission pairs
  and system-role grants (perio_charting pattern); (2) `UPDATE "plans" SET "module_keys" = array_append(…, 'derm.chart')`
  for every plan without it (the specialty is the real gate; pricing D4 is the owner's); (3) a `feature_flags` row
  `derm.chart`, enabled; (4) the `dermatology` registry row → `beta`, `module_keys = {derm.chart}`, coverage lines,
  only `WHERE slug = 'dermatology' AND status = 'requested'`, plus a `specialty_status_changes` row. The registry seed is
  updated too (fresh installs get the same row). `modules.test.ts`'s Enterprise check reads every later migration's
  `array_append … WHERE` lines instead of one hard-wired file.
- **Rationale**: plan module lists and registry statuses change only through data steps or the console (survey 5–7); a
  guarded `UPDATE` keeps an operator's later edits.
- **Alternatives**: a boot-time "promote" in `seedRegistry` (would re-run forever and fight the console).

## R9 — Seeding the specialty's catalogue and services

- **Decision**: a seam `shared/specialty-seeders.ts` — `registerSpecialtySeeder(slug, (organizationId) => Promise<void>)`
  and `runSpecialtySeeders(organizationId, slugs)`; `specialty.service` calls it after `setForOrganization` and
  `assignInitial` for the slugs the clinic now holds, and `provisionAllOrganizations` calls it at boot for every
  organisation (insert-only, so cheap and idempotent). The dermatology module registers a seeder that inserts
  `DERM_CATALOG_SEED` entries (seed keys `derm:<code or slug>`, through a new `clinicalCatalogService.seedEntries(org,
  entries)` that generalises `seedOrganizationIn`) and `DERM_SERVICES` for every branch (insert-only by name, `specialty`
  = `dermatology`, `code` = `DERM-…`, price 0) through `serviceService.seedBranchServices`-style helper with a list.
- **Rationale**: the specialty module stays free of the dermatology module (one-way imports, like the clinical hooks);
  existing design-partner clinics get later catalogue additions at the next boot.
- **Alternatives**: seeding in a migration (catalogue rows need `search_text` folding from TypeScript); seeding on first
  dermatology request (racy, surprising).

## R10 — Photographs through the documents service

- **Decision**: `POST /derm-lesions/:id/photos` runs `requirePermissions(derm_chart:observe, documents:upload)`, the
  documents module's `uploadSingle` multer middleware (same 20 MB limit), then `dermService.addPhoto` which checks the
  consent (DM6), calls `documentService.upload({ patient_id, category: 'photo', encounter_id, title }, file, viewer)`
  and writes the `derm_lesion_photos` link in the same flow (on link failure the document is archived). The route is
  `selfAudited`: the service records the document `create` and the lesion `update` entries itself; downloads keep going
  through `GET /documents/:id/download` (sensitive read already audited).
- **Rationale**: one storage, privacy and audit path; the survey confirmed `upload` takes a buffer and a viewer.
- **Alternatives**: two calls from the client (upload, then link) — a photograph could exist unlinked and without a
  consent check.

## R11 — Tables and row-level security

- **Decision**: six tables (`derm_lesions`, `derm_lesion_observations`, `derm_lesion_photos`, `derm_biopsies`,
  `derm_procedure_settings`, `derm_photo_consents`), each with `organization_id NOT NULL DEFAULT
  NULLIF(current_setting('app.organization_id', true), '')::uuid`, `ENABLE` + `FORCE ROW LEVEL SECURITY` and the
  `tenant_isolation` policy (tenant_domains pattern); all classified `DELETE` (exported) in `shared/tenant-tables.ts`.
- **Rationale**: every write runs in the organisation's context; the default plus the policy's `WITH CHECK` refuses a
  cross-clinic row; `rls.test.ts` and `tenant-tables.test.ts` cover the new tables automatically.

## R12 — Lesion numbers

- **Decision**: `nextSequenceTx(tx, org, 'derm_lesion:<patient_id>')` inside the create transaction plus a unique index
  `(patient_id, number)`.
- **Rationale**: the existing per-organisation counter table gives gap-tolerant, never-reused numbers without a lock on
  the patient row.

## R13 — Seams used

- **Decision**: `derm.timeline.ts` (type `derm`, `derm_chart:read`), `derm.summary.ts` (key `skin`), `derm.follow-up.ts`
  (follow-up kind `biopsy` with `follow_up_notes` = method + lesion number, alert kind `biopsy_overdue`, link
  `/patients/:id?tab=skin&lesion=:lesionId`), imported by `derm.routes.ts`. No clinical hook is needed: procedures stay
  untouched and settings are a separate call after the procedure is saved.
- **Rationale**: the same registration pattern as perio (`perio.follow-up.ts`) and plans.

## R14 — Clinic app

- **Decision**: hub tab `skin` (`can('derm_chart','read')`) between *perio* and *plans*; visit panel `skin` after
  `chart`; components in `client/src/components/derm/` — `BodyMap` (original SVG front/back outline drawn in code, a
  light island, `dir="ltr"`, sites as buttons + a site list), `LesionDialog`, `LesionPanel` (observations, gallery,
  biopsies, procedures), `CompareDialog`, `ObservationDialog`, `BiopsyDialog` / `BiopsyResultDialog` /
  `BiopsyNotifyDialog`, `PhotoConsentCard` + dialog, `DermSettingsSection` (in the procedure dialog when the clinic has
  `derm.chart` and the service's code starts `DERM-`); reports `SkinSummaryReport`, `PhotoConsentReport` on
  `ReportDocument` (report kinds `skin_summary`, `photo_consent` on both sides). Follow-ups page renders the `biopsy`
  kind; the bell renders `alerts.biopsy_overdue`.
- **Rationale**: mirrors the dental chart's placement and the kit; tabs gate on `can()` because entitlements already
  narrow effective permissions (survey 11).

## R15 — Public site and console

- **Decision**: `landing/src/data/snapshot.fallback.json` gets the beta dermatology row (early-access screen, coverage);
  the console needs no new screen — assigning the specialty already allows `beta`; the console's plan editor lists the
  new module from the catalogue.

## R16 — Tests

- **Decision**: server — `tests/derm/` (lesions, observations + flags, photos + consent, biopsies + follow-up + alert,
  settings, seeding, entitlement and dental isolation, two-clinic isolation, audit), RBAC matrix routes, auth-matrix
  contract, migration grant replay, registry tests updated (dermatology `beta`); client — BodyMap keyboard path, lesion
  and biopsy dialogs, hub tab and visit panel gating, reports; console — mirror type; landing — fallback row. Headless walk
  with one dermatology clinic and one dental clinic.

## Sources (clinical)

- NHS Data Dictionary — Dermatologist body site classification:
  https://v2.datadictionary.nhs.uk/data_dictionary/attributes/d/den/dermatologist_body_site_classification_de.asp@shownav=0.html
- ISIC anatomic terminology Delphi (JMIR Dermatology 2020): https://derma.jmir.org/2020/1/e18149/XML
- Early diagnosis of cutaneous melanoma: revisiting the ABCD criteria (JAMA 2004): https://pubmed.ncbi.nlm.nih.gov/15585738/
- NHS Dumfries & Galloway — malignant melanoma referral: https://rightdecisions.scot.nhs.uk/dgrefhelp-nhs-dumfries-galloway/dermatology/malignant-melanoma
- TMLT — risk management for dermatologists: https://www.tmlt.org/resource/risk-management-for-dermatologists
- CMS/CAP MIPS measure 440 (2025): https://documents.cap.org/documents/2025_Measure_440_MIPSCQM42.pdf
- RCPath audit template (turnaround): https://rcpath.org/asset/67C9A331%2DA780%2D4115%2DB23ABA0B579EE548
- PCDS consent for photography: https://www.pcds.org.uk/files/general/Consent-for-Photography-PCDS-updated-june-23.docx
- Patient perspectives on clinical photography (2023): https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10319330/
- Berkshire Healthcare — digital photography policy: https://berkshirehealthcare.nhs.uk/media/109514496/ccr-bpd017-digital-photography.pdf
