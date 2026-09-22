# Data Model — 009 encounters

Three new tables, four new Prisma enums, one hand-written migration
`server/prisma/migrations/20260923090000_encounters/migration.sql`. Existing tables are unchanged
except for the back-relations Prisma requires on `Branch`, `User`, `Patient`, `Appointment` and
`Service`.

## Enums

| Enum | Values |
|---|---|
| `EncounterStatus` | `in_progress`, `completed`, `cancelled` |
| `DiagnosisType` | `primary`, `secondary` |
| `DiagnosisSeverity` | `mild`, `moderate`, `severe` |
| `ProcedureStatus` | `completed`, `cancelled` |

## encounters

| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| branch_id | uuid | FK → branches | org resolved through `branch.organization_id` |
| appointment_id | uuid | FK → appointments, nullable, **unique-when-active** | walk-in ⇒ null (rule 1) |
| patient_id | uuid | FK → patients | |
| provider_id | uuid | FK → users | must have `is_provider = true` at write time (rule 8) |
| encounter_number | varchar | unique | `ENC-00001`, per-organisation counter (`sequence_counters.name = 'encounters'`) |
| encounter_date | date | required | UTC midnight, like appointments |
| start_time | timestamp(3) | default now | |
| end_time | timestamp(3) | nullable | set on complete, cleared on reopen |
| chief_complaint | text | nullable | seeded from `appointment.chief_complaint` when created from one |
| clinical_notes | text | nullable | |
| examination_notes | text | nullable | |
| follow_up_needed | boolean | default false | |
| follow_up_date | date | nullable | required when `follow_up_needed`, must be future |
| follow_up_notes | text | nullable | |
| status | `EncounterStatus` | default `in_progress` | |
| cancel_reason | varchar(500) | nullable | set on cancel |
| created_by | uuid | FK → users | actor, may differ from provider after a reassignment |
| created_at / updated_at | timestamp(3) | auto | |

Indexes: **`(patient_id, encounter_date)` (§19)**, `(branch_id, encounter_date)`,
`(provider_id, status)`, `(appointment_id)`, unique `(encounter_number)`.
"One active encounter per appointment" is enforced by a **partial unique index**
`CREATE UNIQUE INDEX encounters_appointment_active ON encounters (appointment_id) WHERE status <> 'cancelled'`
(hand-written; Prisma sees it as `@@index([appointment_id])`), so a race cannot create two.

No hard delete: an encounter is `cancelled`, never removed (constitution VIII).

## diagnoses

| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| encounter_id | uuid | FK → encounters | |
| patient_id | uuid | FK → patients | denormalised (rule 5) |
| code | varchar(32) | nullable | ICD-10, future |
| name | varchar(255) | required | |
| description | text | nullable | |
| type | `DiagnosisType` | default `secondary` | |
| severity | `DiagnosisSeverity` | nullable | |
| notes | text | nullable | |
| deleted_at | timestamp(3) | nullable | soft delete; excluded from every read |
| created_at / updated_at | timestamp(3) | auto | `updated_at` added beyond §9 for the audit diff |

Indexes: `(encounter_id)`, `(patient_id)`.

## procedures

| Column | Type | Constraints | Notes |
|---|---|---|---|
| id | uuid | PK | |
| encounter_id | uuid | FK → encounters | |
| patient_id | uuid | FK → patients | denormalised |
| service_id | uuid | FK → services, nullable | optional until 013 (R9) |
| provider_id | uuid | FK → users | defaults to the encounter's provider |
| treatment_plan_id | uuid | nullable, **no FK yet** | reserved for 011 |
| planned_procedure_id | uuid | nullable, **no FK yet** | reserved for 011 (rule 7 wires the status update there) |
| name | varchar(255) | required | snapshot of `service.name` when picked |
| description | text | nullable | |
| tooth_number | int | nullable, 1–32 or 51–85 | dental (010 reads these) |
| tooth_surface | text[] | nullable, ⊆ {M,O,D,B,L,I} | |
| quantity | int | default 1, ≥ 1 | |
| unit_price | decimal(10,2) | required | **snapshot** (rule 6) |
| discount | decimal(10,2) | default 0, ≥ 0, ≤ `unit_price × quantity` | |
| total_price | decimal(10,2) | computed in the service layer | `unit_price × quantity − discount` |
| status | `ProcedureStatus` | default `completed` | cancelled, never deleted |
| notes | text | nullable | |
| performed_at | timestamp(3) | default now | |
| created_at / updated_at | timestamp(3) | auto | |

Indexes: `(encounter_id)`, `(patient_id)`, `(service_id)`.

`treatment_plan_id` / `planned_procedure_id` are plain uuid columns in this feature (validated only as
UUIDs); 011 adds the foreign keys together with the tables they point at.

## Relations added to existing models

| Model | Added |
|---|---|
| `Branch` | `encounters Encounter[]` |
| `User` | `encounters Encounter[] @relation("EncounterProvider")`, `encounters_created Encounter[] @relation("EncounterCreatedBy")`, `procedures Procedure[]` |
| `Patient` | `encounters Encounter[]`, `diagnoses Diagnosis[]`, `procedures Procedure[]` |
| `Appointment` | `encounters Encounter[]` |
| `Service` | `procedures Procedure[]` |

`patients.last_visit_date` (existing column) is written by the encounter service on completion.

## State transitions

| Entity | From → To | Trigger | Side effects |
|---|---|---|---|
| Encounter | — → `in_progress` | `POST /encounters` | number assigned, `start_time` now, appointment → `in_progress` |
| Encounter | `in_progress` → `completed` | `POST /:id/complete` | `end_time` now, appointment → `completed`, `patient.last_visit_date = encounter_date` |
| Encounter | `in_progress` → `cancelled` | `POST /:id/cancel` | `cancel_reason`; appointment left `in_progress` |
| Encounter | `completed` → `in_progress` | `POST /:id/reopen` (full-scope `encounters:update`) | `end_time` cleared, appointment → `in_progress`, audited |
| Appointment | `checked_in` → `in_progress` | encounter created | via `applyEncounterTransition` |
| Appointment | `in_progress` → `completed` | encounter completed | ditto; skipped with `warnings: ["appointment_not_updated"]` if the appointment is `cancelled`/`no_show` |
| Procedure | `completed` → `cancelled` | `PUT /procedures/:id` | row retained |
| Diagnosis | live → soft-deleted | `DELETE /diagnoses/:id` | `deleted_at` set |

## Validation rules (server)

| Field | Rule | Failure key |
|---|---|---|
| `appointment_id` | must be `checked_in` or `in_progress` | `errors.appointment_not_ready` (409) |
| `appointment_id` | no non-cancelled encounter already | `errors.encounter_exists` (409, `details.encounter_id`) |
| `patient_id` vs appointment | must agree | `errors.appointment_patient_mismatch` (400) |
| patient `status` | must be `active` | `errors.patient_inactive` (409) |
| actor / `provider_id` | `is_provider = true` | `errors.providers_only` (403) / field error |
| `follow_up_date` | required when `follow_up_needed`, future | field errors |
| completion | at least one of complaint / notes / diagnosis / procedure | `errors.encounter_empty` (400) |
| parent encounter | `in_progress` for any child or PUT write | `errors.encounter_not_editable` (409) |
| `quantity` | int ≥ 1 | field error |
| `unit_price` | decimal ≥ 0, required when no `service_id` | field error |
| `discount` | 0 ≤ discount ≤ `unit_price × quantity` | `errors.discount_exceeds_total` |
| `tooth_number` | 1–32 or 51–85 | field error |
| `tooth_surface[]` | ⊆ {M,O,D,B,L,I} | field error |

## Audit registry entries

| route | entityType | model | sensitiveRead |
|---|---|---|---|
| `encounters` | `encounter` | `encounter` | **yes** |
| `diagnoses` | `diagnosis` | `diagnosis` | no |
| `procedures` | `procedure` | `procedure` | no |

## Seed — default services (idempotent, `findFirst({ branch_id, name })`)

Consultation · Dental cleaning (scaling) · Composite filling · Root canal treatment (anterior) ·
Root canal treatment (molar) · Tooth extraction (simple) · Surgical extraction · Periapical X-ray —
each with a `duration` and a `price`; Arabic names are not stored (the catalogue is data, not a
translation key; 013 adds bilingual service names if the owner asks).

## Locale keys

**Server** `errors.*` — 11 new keys: `encounter_not_found`, `diagnosis_not_found`, `procedure_not_found`,
`appointment_not_ready`, `appointment_patient_mismatch`, `encounter_exists`, `encounter_not_editable`,
`encounter_empty`, `providers_only`, `discount_exceeds_total`, `invalid_encounter_transition`.
`errors.patient_inactive` **already exists** (`en/translation.json:43`) and is reused — do not re-add it. `fields.*`: `chief_complaint`, `clinical_notes`, `examination_notes`,
`follow_up_date`, `provider_id`, `service_id`, `quantity`, `unit_price`, `discount`, `tooth_number`,
`tooth_surface`, `severity`, `reason`.

**Client**: new namespaces `encounters.*` (list page, filters, columns, statuses) and `encounter.*`
(clinical screen: sections, notes, diagnoses, procedures, follow-up, actions, confirmations,
read-only notice); additions to `patient_profile.*` (`new_encounter` becomes live, `visits`),
`appointments.*` (`start_visit`), `nav.*` (`visits`), `timeline.*` (`encounter`).
