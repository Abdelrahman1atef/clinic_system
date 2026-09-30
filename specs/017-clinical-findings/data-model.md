# Data Model: Clinical Findings (017)

One migration, `<ts>_clinical_findings`, is created with `npm run prisma:migrate -- --name clinical_findings`. Its
schema changes are generated; the data step at the end is hand-written (research R2). MVP v1.10 §9, §19 and §20.

## New enums

```prisma
/// Spec §9 (v1.10) — what a visit finding records.
enum ClinicalFindingKind { diagnosis symptom sign chronic_condition }
/// Spec §9 (v1.10) — diagnoses only.
enum DiagnosisCertainty { suspected provisional confirmed }
/// Spec §9 (v1.10) — catalogue code systems.
enum ClinicalCodeSystem { icd10_cm local }
```

## New table `clinical_catalog_items` (`ClinicalCatalogItem`)

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | `gen_random_uuid()` |
| organization_id | uuid FK → organizations | required; `ON DELETE RESTRICT` |
| seed_key | varchar(64) null | set on seeded rows only (the ICD code or `local:<slug>`); unique per organisation |
| kind | ClinicalFindingKind | required |
| code_system | ClinicalCodeSystem | required; `icd10_cm` for seeded ICD entries, `local` for clinic entries |
| code | varchar(32) null | trimmed and upper-cased; unique per (organization_id, code_system) when not null |
| name | varchar(255) | required (English) |
| name_ar | varchar(255) | required (Arabic) |
| synonyms | text[] default `{}` | ≤ 20 items, each ≤ 100 characters, trimmed, de-duplicated |
| search_text | text | derived by the service: `foldSearchText([code, name, name_ar, ...synonyms].join(' '))` (research R5) |
| dental_condition | ToothConditionType null | chart mapping; mutually exclusive with `tooth_status` |
| tooth_status | ToothStatus null | chart mapping |
| is_system | boolean default false | true for seeded rows: `seed_key`, `kind`, `code_system`, `code` and `name` are fixed |
| is_active | boolean default true | false hides the entry from search; there is no delete |
| created_at / updated_at | timestamptz | auto |

**Indexes (§19 v1.10)**:
- unique `(organization_id, code_system, code)` — Postgres allows several NULL codes;
- unique `(organization_id, seed_key)`;
- b-tree `(organization_id, kind, is_active)`;
- GIN `(search_text gin_trgm_ops)`.

**MVP v1.10 table**: this plan adds the `seed_key` row (optional, unique per organisation, set on seeded entries) to
§9 *ClinicalCatalogItem*, as a v1.10 fix-up in the plan commit (constitution I).

## Changed table `diagnoses` (`Diagnosis`)

| Column | Change |
|---|---|
| kind | **new** `ClinicalFindingKind NOT NULL DEFAULT 'diagnosis'` — existing rows become diagnoses |
| certainty | **new** `DiagnosisCertainty NULL` — the service sets `confirmed` on new diagnoses when omitted; `NULL` for other kinds and for rows recorded before v1.10 |
| catalog_item_id | **new** `uuid NULL` FK → clinical_catalog_items `ON DELETE RESTRICT` (entries are never deleted) |
| name_ar | **new** `varchar(255) NULL` — Arabic snapshot |
| tooth_numbers | **new** `integer[] NOT NULL DEFAULT '{}'` — §10 stored numbers, de-duplicated, ≤ 52 |
| type | **changed** to `DiagnosisType NULL` (default dropped) — the service sets `primary`/`secondary` for diagnoses only |
| code / name | unchanged columns; for catalogue findings, copied from the entry by the server |

**Index (§19 v1.10)**: b-tree `(catalog_item_id, created_at)`, for the most-used query.

**Validation** (`encounter.validator.ts`, create and update):
- `kind`: enumIn, create only; update refuses it with 400 `errors.finding_kind_immutable`.
- `certainty`: enumIn, allowed only when the stored or sent kind is `diagnosis`, otherwise 400 field error
  `errors.certainty_diagnosis_only`.
- `type`: allowed only for diagnoses, otherwise 400 field error.
- `catalog_item_id`: uuid, create only. The item must belong to the caller's organisation, be active and have the
  same `kind`. The server then copies its `code`, `name` and `name_ar`; any `name` or `code` sent is ignored.
- `tooth_numbers`: array ≤ 52 of integers passing `isValidToothNumber`, de-duplicated.
- `name_ar`: optional string ≤ 255 (free-text findings may carry both names).

**State**: unchanged. Writes need an in-progress encounter (409 `errors.encounter_not_editable` otherwise), and
removal is a soft delete.

## Changed data `patients.chronic_conditions`

This is not a schema change. The list gains `"name / name_ar"` entries through §9 rule 13 (research R4).

## Permissions (data step, research R2)

| Pair | Owner | Admin | Doctor | Assistant | Receptionist | Accountant |
|---|---|---|---|---|---|---|
| clinical_catalog:read | all | all | all | all | — | — |
| clinical_catalog:write | all | all | — | — | — | — |
| encounters:record_findings | all | all | own | all (d) | — | — |

The same rows go into `server/src/config/permissions.ts`, with `row('encounters','record_findings', true, true,
'own', true, false, false)`. The migration inserts the three `permissions` rows and the system-role
`role_permissions` of every existing organisation, all with `ON CONFLICT DO NOTHING`.

## Client types (`client/src/api/`)

```text
encounters.ts   FindingKind, DiagnosisCertainty; Diagnosis += kind, certainty, catalog_item_id, name_ar, tooth_numbers;
                type: DiagnosisType | null; DiagnosisInput += same (kind/catalog_item_id create-only)
clinical-catalog.ts  CatalogItem { id, kind, code_system, code, name, name_ar, synonyms, dental_condition, tooth_status,
                     is_system, is_active }; search(q, kind), mostUsed(kind) (same GET without q), create, update,
                     deactivate, activate
```
