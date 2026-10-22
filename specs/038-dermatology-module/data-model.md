# Data model: Dermatology module (038)

All tables: UUID `id`, `organization_id uuid NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true),
'')::uuid` (FK organizations), forced row-level security with the `tenant_isolation` policy, `created_at`, `updated_at`
(timestamptz, default now()). Names follow Appendix A (snake_case plural tables, UPPER_SNAKE enums in Prisma mapped to
lower-case values like the existing enums).

## Enums

| Enum | Values |
|---|---|
| `DermBodySite` | BAD body-site codes as slugs: `scalp`, `face`, `forehead_temples`, `eyelid_periocular`, `eye`, `nose`, `cheek`, `lips_perioral`, `mouth`, `tongue`, `teeth_gingivae`, `beard_area`, `neck`, `ear`, `toe`, `foot_plantar`, `palmoplantar`, `hand_palmar`, `finger_thumb`, `forearm_wrist`, `arm`, `leg_ankle`, `thigh`, `fingernails`, `nails_paronychial`, `toenails`, `trunk`, `flexures`, `genital`, `penis`, `vulva`, `scrotum`, `perianal_perineal`, `breast_nipple`, `umbilicus`, `axilla` (36) |
| `DermSide` | `left`, `right`, `midline`, `none` |
| `DermView` | `front`, `back` |
| `DermLesionType` | `macule`, `patch`, `papule`, `plaque`, `nodule`, `vesicle`, `bulla`, `pustule`, `wheal`, `cyst`, `erosion`, `ulcer`, `crust`, `scale`, `scar`, `naevus`, `other` |
| `DermColour` | `skin_coloured`, `pink`, `red`, `purple`, `brown`, `dark_brown`, `black`, `blue_grey`, `white`, `yellow`, `multicoloured` |
| `DermBorder` | `well_defined`, `ill_defined`, `irregular` |
| `DermDistribution` | `single`, `grouped`, `linear`, `annular`, `scattered`, `symmetrical`, `generalised` |
| `DermLesionStatus` | `active`, `resolved`, `excised` |
| `DermAnswer` | `yes`, `no`, `not_assessed` |
| `DermBiopsyMethod` | `shave`, `punch`, `incisional`, `excisional` |
| `DermBiopsyStatus` | `awaiting_result`, `resulted`, `cancelled` |
| `DermMargins` | `clear`, `involved`, `not_stated` |
| `DermInformedHow` | `in_person`, `phone`, `message` |
| `DermSettingsKind` | `laser`, `cryotherapy`, `injection` |

## `derm_lesions`

| Column | Type | Rules |
|---|---|---|
| `patient_id` | uuid FK patients | required |
| `number` | int | ≥ 1, from `nextSequenceTx(org, 'derm_lesion:<patient_id>')`; UNIQUE (`patient_id`, `number`) |
| `body_site` | DermBodySite | required |
| `side` | DermSide | default `none` |
| `view` | DermView | required |
| `pos_x`, `pos_y` | numeric(4,3) | 0–1, marker position on the view; required |
| `lesion_type` | DermLesionType | required |
| `size_mm` | numeric(4,1) | 0.1–999.9, optional |
| `colour` | DermColour | optional |
| `border` | DermBorder | optional |
| `distribution` | DermDistribution | optional |
| `note` | varchar(1000) | optional |
| `status` | DermLesionStatus | default `active` |
| `status_on` | date | required when status ≠ active, else null |
| `warning_abcde` | bool | default false; recomputed (DM5) |
| `clinical_concern` | bool | default false; doctors only |
| `first_encounter_id` | uuid FK encounters | optional |
| `created_by` | uuid FK users | required |
| `deleted_at` | timestamptz | soft delete (DM4) |

Indexes: (`organization_id`, `patient_id`) WHERE `deleted_at IS NULL`; unique (`patient_id`, `number`).

## `derm_lesion_observations`

| Column | Type | Rules |
|---|---|---|
| `lesion_id` | uuid FK derm_lesions | required |
| `encounter_id` | uuid FK encounters | optional (same patient, not cancelled) |
| `observed_on` | date | required, not in the future |
| `size_mm` | numeric(4,1) | optional, 0.1–999.9 |
| `asymmetry`, `border_irregular`, `colour_varied`, `diameter_6mm`, `evolving` | DermAnswer | default `not_assessed` |
| `dermoscopy_note`, `note` | varchar(1000) | optional |
| `recorded_by` | uuid FK users | required |

Index: (`lesion_id`, `observed_on` DESC). A save also updates the lesion's `size_mm` (when given) and `warning_abcde`.

## `derm_lesion_photos`

| Column | Type | Rules |
|---|---|---|
| `lesion_id` | uuid FK derm_lesions | required |
| `document_id` | uuid FK documents | required, UNIQUE (a photograph belongs to one lesion) |
| `observation_id` | uuid FK derm_lesion_observations | optional |

The document is a patient document, category `photo`, `encounter_id` set when taken in a visit.

## `derm_biopsies`

| Column | Type | Rules |
|---|---|---|
| `lesion_id` | uuid FK derm_lesions | required |
| `encounter_id` | uuid FK encounters | optional |
| `procedure_id` | uuid FK procedures | optional (the charged biopsy procedure) |
| `taken_on` | date | required, not in the future |
| `method` | DermBiopsyMethod | required |
| `laboratory` | varchar(150) | optional |
| `specimen_label` | varchar(60) | optional |
| `status` | DermBiopsyStatus | default `awaiting_result` |
| `cancel_reason` | varchar(300) | required when cancelled (3–300) |
| `diagnosis_item_id` | uuid FK clinical_catalog_items | optional |
| `diagnosis_text` | varchar(300) | required when resulted and no catalogue item |
| `margins` | DermMargins | required when resulted |
| `resulted_on` | date | required when resulted; ≥ `taken_on` |
| `report_document_id` | uuid FK documents | optional |
| `patient_informed_on` | date | optional; only when resulted; ≥ `resulted_on` |
| `patient_informed_how` | DermInformedHow | required with `patient_informed_on` |
| `recorded_by`, `resulted_by` | uuid FK users | recorded required; resulted when resulted |

Index: (`organization_id`, `status`) WHERE `status = 'awaiting_result' OR patient_informed_on IS NULL` (follow-up list).

State machine: `awaiting_result → resulted` (result) · `awaiting_result → cancelled` (reason) · `resulted` stays
`resulted` (notification adds the two fields once). A result clears the lesion's `warning_abcde`; `excisional` +
`clear` sets the lesion `excised` with `status_on = resulted_on` when it is still active.

## `derm_procedure_settings`

| Column | Type | Rules |
|---|---|---|
| `procedure_id` | uuid FK procedures | required, UNIQUE |
| `kind` | DermSettingsKind | required |
| `settings` | jsonb | validated per kind: laser `{device (≤100), wavelength_nm 100–12000, fluence_j_cm2 0–1000, spot_mm 0.1–50, pulses 1–100000, area (≤200)}`; cryotherapy `{cycles 1–10, freeze_seconds 1–120}`; injection `{product (≤100), dose (≤50), units 0–1000, sites (≤200)}` — every field optional, unknown keys refused |
| `lesion_ids` | uuid[] | 0–50 lesions of the same patient (checked by the service) |

## `derm_photo_consents`

| Column | Type | Rules |
|---|---|---|
| `patient_id` | uuid FK patients | required |
| `clinical_record`, `teaching`, `publication` | bool | required |
| `consented_on` | date | required, not in the future |
| `verbal` | bool | default false (a verbal consent is clinical record only) |
| `signed_document_id` | uuid FK documents | optional |
| `withdrawn_on` | date | optional; ≥ `consented_on` |
| `recorded_by` | uuid FK users | required |

The current consent is the latest by `consented_on`, `created_at`; it allows photographs when `clinical_record` and not
`withdrawn_on`.

## Reference data (code, not tables)

- `derm.constants.ts`: `BODY_SITES` — slug, BAD code, `name_key`, views it is drawn on, takes a side; the enums' value
  lists; `WARNING_SIZE_MM = 6`; `BIOPSY_TURNAROUND_DAYS = 14`; settings schemas.
- `derm.seed.ts`: `DERM_CATALOG_SEED` (catalogue entries, `seed_key` `derm:…`), `DERM_SERVICES` (name, name_ar, code
  `DERM-…`, duration, settings kind).

## Changes outside the module (generic, no dermatology columns)

- `plans.module_keys` += `derm.chart` (data step); `feature_flags` row `derm.chart`; `specialties` row `dermatology` →
  beta (data step); `permissions` / `role_permissions` rows for `derm_chart` (data step).
