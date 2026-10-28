# Data model: Prescriptions — phase 1 (053)

All new tables: UUID `id`, `organization_id uuid NOT NULL DEFAULT NULLIF(current_setting('app.organization_id', true),
'')::uuid` (FK organizations — the 038 pattern, `schema.prisma:1302`, so child rows need no trigger), `ENABLE` + `FORCE ROW
LEVEL SECURITY` with the `tenant_isolation` policy (`20261023120000_dermatology_module/migration.sql:291-323`),
`created_at`, `updated_at`. Tenant-tables class **DELETE** (exported, deleted with the clinic — `shared/tenant-tables.ts:36`).
Prisma enums UPPER-cased names, lower-case values (Appendix A).

## Enums

| Enum | Values | Phase |
|---|---|---|
| `DrugForm` | tablet, capsule, suspension, syrup, solution, mouthwash, gel, paste, ointment, cream, drops, lozenge, spray, other | 1a |
| `DrugRoute` | oral, oromucosal, topical, sublingual, other | 1a |
| `DoseUnit` | mg, g, ml, tablet, capsule, drop, application, puff, lozenge, sachet, other | 1a |
| `DoseFrequency` | once_daily, bid, tid, qid, q4h, q6h, q8h, q12h, at_bedtime, stat (times a day 1,2,3,4,6,4,3,2,1,1 — `shared/dose.ts`) | 1a |
| `QuantityUnit` · `DrugPregnancyAdvice` | tablet, capsule, ml, bottle, tube, pack, sachet, other · none, caution, avoid | 1a |
| `PrescriptionStatus` · `PrescriptionPaymentRoute` · `PrescriptionPaperSize` | draft, issued, cancelled · cash, insurance · a5, a4 | 1a |
| `AllergyStatus` · `PregnancyStatus` | unknown, none_known, listed · pregnant, breastfeeding | 1b |
| `MessageTemplateType` += `prescription`; `MessageRelatedType` += `prescription` (own migration — enum values) | | 1b |

Safety classes are **module constants** validated at the boundary (`SAFETY_CLASSES` in `shared/prescription-safety.ts`:
penicillin, beta_lactam, cephalosporin, macrolide, lincosamide, nitroimidazole, tetracycline, nsaid, paracetamol, azole,
antiviral, chlorhexidine, corticosteroid, local_anaesthetic, fluoride) — rule content evolves with the clinical review.

## `drug_catalog_items` (1a)

| Column | Type | Rules |
|---|---|---|
| `seed_key` | varchar(80) | null for clinic rows; UNIQUE (`organization_id`, `seed_key`); seeded rows lock the four identity fields below |
| `generic_name` / `generic_name_ar` | varchar(150) | Latin INN required (identity); Arabic optional |
| `brand_names` | text[] | ≤ 10, each ≤ 60 (search only, never printed) |
| `search_text` | text | `foldSearchText` of names + brands (`shared/arabic.ts:20`); GIN trigram index as `clinical_catalog_items` |
| `form` / `route` | DrugForm / DrugRoute | required (identity) |
| `strength` | varchar(60) | display text "250 mg/5 mL" (identity) |
| `strength_mg`, `strength_per_ml` | numeric(10,3) | optional; mg per unit (tablet) or per `strength_per_ml` mL — dose maths |
| `atc_code` | varchar(10) | optional |
| `default_dose` + `dose_unit`, `default_frequency`, `default_duration_days` | numeric(8,2) + DoseUnit, DoseFrequency, smallint 1–90 | optional |
| `default_instructions_en` / `_ar` | varchar(300) | optional |
| `max_daily_mg_adult` | numeric(10,2) | optional; null → no adult maximum check (*info*) |
| `min_age_years` | numeric(4,1) | optional |
| `paed_mg_per_kg_dose_min` / `_max`, `paed_max_mg_per_kg_day`, `paed_max_single_mg` | numeric(8,2) | optional; used in 1b |
| `safety_classes` | text[] | ⊆ `SAFETY_CLASSES` |
| `pregnancy` | DrugPregnancyAdvice | default none |
| `controlled` | bool | default false; true → never issuable (D9) |
| `is_system`, `is_active` | bool | deactivate only — never deleted |
| `created_by` | uuid FK users | null for seeded rows |

Indexes: (`organization_id`, `is_active`); GIN (`search_text` gin_trgm_ops).

## `prescriptions` (1a)

| Column | Type | Rules |
|---|---|---|
| `branch_id`, `patient_id`, `encounter_id` | uuid FKs | required; the visit's branch and patient |
| `prescriber_id` | uuid FK users | the creator while a draft; set to the issuing provider at issue (RX3) |
| `status` | PrescriptionStatus | default draft; draft → issued → cancelled; draft → (soft-deleted) |
| `number` | varchar(20) | null until issue; `RX-YYYY-NNNNN` from `nextSequenceTx(tx, org, yearlySequenceName('prescription', issued_at, tz))` (`shared/sequence.ts:26,41`); UNIQUE (`organization_id`, `number`) WHERE NOT NULL |
| `verification_code` | char(8) | at issue; Crockford base32 without I L O U; UNIQUE (`organization_id`, `verification_code`) WHERE NOT NULL |
| `issued_at`; `cancelled_at`, `cancelled_by`, `cancel_reason` | timestamptz; timestamptz, uuid, varchar(300) | at issue; all three on cancel (reason 3–300) |
| `supersedes_id` | uuid FK prescriptions | the cancelled one a *Correct* replaced; UNIQUE WHERE NOT NULL |
| `payment_route` | PrescriptionPaymentRoute | default from the patient's current coverage file type |
| `coverage_snapshot` | jsonb | at issue when insurance: insurer name/name_ar, member_number, policy, card_expiry |
| `patient_age_months` | int | at issue |
| `weight_kg`, `weight_on` | numeric(5,2), date | at issue when a weight was used (1b) or known |
| `allergies_snapshot`, `allergy_status_snapshot` | text[], AllergyStatus | at issue (the status from 1b; null before). *As built in 1a: only `allergies_snapshot`; the `allergy_status_snapshot` column arrived with the 1b `AllergyStatus` enum (`…_prescriptions_speed`, nullable — null on prescriptions issued before).* |
| `prescriber_snapshot` | jsonb | at issue: name, name_ar, specialty, license_number |
| `print_language` | varchar(2) | ar / en, default the patient's `preferred_language` |
| `notes` | varchar(500) | optional, printed |
| `safety_acknowledgements` | jsonb | at issue: `{ shown: Warning[], acknowledged: string[], reason: string | null }` |
| `created_by`; `deleted_at` | uuid FK users; timestamptz | `deleted_at` on drafts only (discard, visit cancelled) |

Indexes: (`organization_id`, `patient_id`, `issued_at` DESC); (`encounter_id`); (`organization_id`, `branch_id`,
`issued_at`) — the Today field and the receptionist's look-up.

## `prescription_items` (1a)

| Column | Type | Rules |
|---|---|---|
| `prescription_id` | uuid FK prescriptions | required; UNIQUE (`prescription_id`, `position`) |
| `position` | smallint | 1–10 |
| `drug_catalog_item_id` | uuid FK drug_catalog_items | optional (free text allowed, like §9 rule 12 findings) |
| `generic_name`, `generic_name_ar`, `form`, `strength`, `route`, `safety_classes` | snapshots | copied from the entry; typed for free text |
| `dose` + `dose_unit` | numeric(8,2) > 0 + DoseUnit | required |
| `frequency` | DoseFrequency | required |
| `prn`, `prn_reason` | bool, varchar(120) | reason required when prn |
| `duration_days` | smallint 1–90 | required unless `frequency = stat` |
| `quantity` + `quantity_unit` | numeric(8,2) + QuantityUnit | default `quantityFor(…)`, editable |
| `mg_per_kg` | numeric(6,2) | 1b child dosing, else null |
| `instructions_en` / `instructions_ar` | varchar(300) | optional (040 suggestions) |
| `substitution_allowed` | bool | default true; false prints "Do not substitute" |
| `indication` | varchar(200) | optional |

Indexes (as built): UNIQUE (`prescription_id`, `position`); (`organization_id`); (`drug_catalog_item_id`, `created_at`) —
the catalogue's *most used in 180 days* (RX13).

## `prescription_diagnoses` (1a)

`prescription_id` FK, `diagnosis_id` FK diagnoses (kind `diagnosis`, same encounter), snapshot `code` varchar(32),
`name` varchar(255), `name_ar` varchar(255). UNIQUE (`prescription_id`, `diagnosis_id`). A removed (soft-deleted) finding
is dropped from drafts at read and issue; an issued prescription keeps its snapshot.

## `prescription_sets` (1b)

| Column | Type | Rules |
|---|---|---|
| `owner_user_id` | uuid FK users (ON DELETE CASCADE) | null = clinic-wide (Drug Catalog Write); else personal (its owner only) |
| `name` / `name_ar` | varchar(80), both nullable | at least one — CHECK `prescription_sets_name_check` |
| `diagnosis_codes` | text[] | ≤ 20 ICD-10 codes (upper case, each once, ≤ 32 characters) — CHECK; a set matches when the visit's code starts with one (`K04` ⊂ `K04.7`) |
| `items` | jsonb | 1–10 lines — CHECK `jsonb_typeof = 'array'` and length 1–10. A line: `drug_seed_key` (seeded sets) or `drug_catalog_item_id` (clinic sets), or a typed drug `generic_name`, `generic_name_ar`, `form`, `strength`, `route`; then only what it sets of `dose`, `dose_unit`, `frequency`, `duration_days`, `prn` + `prn_reason`, `mg_per_kg`, `instructions_en`, `instructions_ar` (the rest comes from the entry's defaults when the set is used). Validated by the service (entries of the clinic, never controlled; a typed line with its form and regimen) |
| `seed_key` | varchar(80) | seeded clinic-wide sets `dental:<slug>`; UNIQUE (`organization_id`, `seed_key`) (NULLs distinct) |
| `position` | int, default 0 | order; `is_active` bool; `deleted_at` soft delete; `created_by` uuid FK users (ON DELETE SET NULL) |

Index: (`organization_id`, `owner_user_id`, `is_active`). Personal sets ≤ 50 per user (422 `prescription_set.personal_limit`).
Forced RLS `tenant_isolation`; tenant-tables DELETE (exported).

## Changes to existing tables

- `organizations.prescription_paper_size` PrescriptionPaperSize default `a5` (1a, Organization Write).
- `patients.allergy_status` AllergyStatus NOT NULL default `unknown`; data step `listed` where `cardinality(allergies) > 0`
  (1b, `-- rollback-safe: additive column, backfill only`).
- `patients.pregnancy_status` PregnancyStatus null, `pregnancy_status_on` date, `pregnancy_due_on` date (1b); CHECK
  `patients_pregnancy_dates_check` — the dates only with a status.
- Data rows: `permissions` / `role_permissions` (1a: Owner, Admin, Doctor, Assistant; 1b: Receptionist print);
  `plans.module_keys` += `core.prescriptions`; `feature_flags` row `core.prescriptions` enabled.

## Migrations as built (1a)

- `20261029140000_prescriptions_enum` — `TextSuggestionContext` += `prescription_instructions`, `prescription_notes`
  (`-- rollback-safe`; on its own because an added enum value cannot be used in the transaction that adds it).
- `20261029150000_prescriptions` — the nine 1a enums, `organizations.prescription_paper_size`, the four tables with FKs,
  indexes (the unique indexes are plain — PostgreSQL treats NULLs as distinct, so unset numbers / codes / seed keys never
  collide), CHECKs (positions 1–10, dose > 0, duration 1–90, print language, a draft has no number / code / `issued_at`,
  an issued or cancelled row has all three, a cancelled row has its reason and time), ENABLE + FORCE RLS with
  `tenant_isolation` on all four, and the data steps (permission pairs, per-organisation grants under
  `set_config('app.organization_id')`, plans, the flag row).

## Migrations as built (1b)

- `20261029160000_prescriptions_speed_enum` — `MessageTemplateType` += `prescription`, `MessageRelatedType` +=
  `prescription` (`-- rollback-safe: enum values added`; on its own — the next migration and the application use them).
- `20261029170000_prescriptions_speed` — enums `AllergyStatus` (unknown, none_known, listed) and `PregnancyStatus`
  (pregnant, breastfeeding); `patients.allergy_status` (NOT NULL default `unknown`), `pregnancy_status`,
  `pregnancy_status_on`, `pregnancy_due_on` + CHECK; `prescriptions.allergy_status_snapshot`; table `prescription_sets`
  (FKs organisation RESTRICT, owner CASCADE, creator SET NULL; unique (`organization_id`, `seed_key`); index
  (`organization_id`, `owner_user_id`, `is_active`); CHECKs name / items 1–10 / ≤ 20 codes; ENABLE + FORCE RLS
  `tenant_isolation`); one DATA STEP per organisation under `set_config('app.organization_id')`: `allergy_status =
  'listed'` where allergies exist and the status is still `unknown` (a `none_known` is never touched), and the system
  Receptionist's `prescriptions:print` (`all`; the service narrows it, §28 RX16) — idempotent (`-- rollback-safe:
  additive column, backfill only`). The six starter sets and the six `prescription` message templates are inserted by the
  application (insert-only), never here.
