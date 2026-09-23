# Data Model: Dental Chart (Odontogram)

Feature `010-dental-chart` · Spec §10, §4, §19 · research [R3, R4, R6, R9, R10](./research.md)

One migration `server/prisma/migrations/<timestamp>_dental_chart/` (created with
`npm run prisma:migrate -- --name dental_chart`): 4 tables, 5 enums, indexes below. Nothing is
backfilled. Existing `procedures` gains only the back-relation (no column change).

## Enums (Prisma, values lower-case like the existing enums)

| Enum | Values | Source |
|---|---|---|
| `DentalChartType` | `adult`, `child` | §10 DentalChart.chart_type |
| `ToothStatus` | `present`, `missing`, `implant`, `impacted`, `unerupted` | §10 ToothRecord.status |
| `ToothConditionType` | `caries`, `fracture`, `abscess`, `periodontitis`, `erosion`, `other` | §10 ToothCondition.condition |
| `ToothConditionSeverity` | `mild`, `moderate`, `severe` | §10 ToothCondition.severity |
| `ToothConditionStatus` | `active`, `treated`, `monitoring` | §10 ToothCondition.status |

Surfaces (`M, O, D, B, L, I`) stay `String[]`, validated at the boundary from `shared/teeth.ts` —
the same representation as 009 `procedures.tooth_surface`.

## `dental_charts` — DentalChart

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK, default uuid |
| patient_id | UUID | FK → patients, **unique** (one chart per patient) |
| chart_type | DentalChartType | required, default `adult` |
| notes | Text | nullable |
| last_updated_at | Timestamp | `@updatedAt`; also touched by every child write (R10) — serves as the table's `updated_at` |
| created_at | Timestamp | default now |

Relations: `patient` (1:1), `teeth` (1:N `tooth_records`).
Creation rule: `chart_type = adult` iff patient age on creation date ≥ 12 or `date_of_birth` is null
(rule 2); creation seeds the dentition's tooth records (rule 3, R3).

## `tooth_records` — ToothRecord

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| dental_chart_id | UUID | FK → dental_charts |
| tooth_number | Int | required; `isValidToothNumber` (1–32, 51–55, 61–65, 71–75, 81–85) |
| status | ToothStatus | default `present` |
| notes | Text | nullable |
| created_at | Timestamp | default now (constitution VIII addition) |
| updated_at | Timestamp | `@updatedAt` |

Indexes: **unique `(dental_chart_id, tooth_number)`** (§19).
Relations: `conditions` (1:N), `procedures` (1:N `tooth_procedures`).
Records of the other dentition are added on demand (mixed dentition, R4/R6) and on type switch; never
deleted.

## `tooth_conditions` — ToothCondition

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| tooth_record_id | UUID | FK → tooth_records, immutable |
| encounter_id | UUID | FK → encounters, nullable, immutable; same patient + `in_progress` at link time (R8) |
| condition | ToothConditionType | required |
| surfaces | String[] | default `[]` (empty = whole tooth); subset of `surfacesFor(tooth)` (R5) |
| severity | ToothConditionSeverity | required |
| description | Text | nullable |
| status | ToothConditionStatus | default `active` |
| diagnosed_at | Timestamp | default now |
| resolved_at | Timestamp | nullable; set on entering `treated`, cleared on leaving it |
| created_at / updated_at | Timestamp | constitution VIII addition |

Indexes: `(tooth_record_id)`, `(encounter_id)`.
State: `active ⇄ monitoring ⇄ treated` (every edge valid, R9). No delete.

## `tooth_procedures` — ToothProcedure

| Column | Type | Constraints |
|---|---|---|
| id | UUID | PK |
| tooth_record_id | UUID | FK → tooth_records (moves when the procedure's tooth changes) |
| procedure_id | UUID | FK → procedures, **unique** (exactly one per tooth-linked procedure) |
| surfaces | String[] | copied from `procedures.tooth_surface` on every sync |
| material | VarChar(100) | nullable |
| shade | VarChar(20) | nullable |
| notes | Text | nullable |
| performed_at | Timestamp | = `procedures.performed_at` |
| deleted_at | Timestamp | nullable — set when the procedure's tooth number is cleared (R6) |
| created_at / updated_at | Timestamp | constitution VIII addition |

Indexes: unique `(procedure_id)`, `(tooth_record_id)`.
"Cancelled" is **derived** from `procedures.status`; never stored here.

## Derived read shapes

- **Tooth (GET teeth)**: record fields + `fdi` + `universal_label` + `dentition` + `type` +
  `valid_surfaces` + `conditions[]` (all statuses, newest first) + `procedure_count` (non-deleted rows
  whose procedure is not cancelled).
- **Tooth procedure history item**: row + `procedure { id, name, status, performed_at }` +
  `encounter { id, encounter_number }` + `provider { id, first_name, last_name }`.

## Touch points on existing models

- `Patient`: `dental_chart DentalChart?` back-relation.
- `Encounter`: `tooth_conditions ToothCondition[]` back-relation.
- `Procedure`: `tooth_procedure ToothProcedure?` back-relation; detail include gains
  `tooth_procedure: { where: { deleted_at: null } }` → serialized as `dental`.

## Amendment 2026-09-23 — surface picker & condition edit (FR-024, FR-025)

No schema, migration or API change. The picker writes the existing `tooth_conditions.surfaces` /
`procedures.tooth_surface` `String[]` (empty list = whole tooth, unchanged), and condition edits use
the existing `PUT /tooth-conditions/:id` fields (`surfaces`, `severity`, `description`); `condition`,
`encounter_id` and `tooth_record_id` stay immutable. Client-only derived data: per-crown geometry in
`components/dental/toothShapes.ts` (research R13/R14).

## Amendment A — 2026-09-23 (FR-026–FR-031, MVP spec v1.2)

**Enum change** — `ToothConditionType` gains 11 values (migration `<ts>_tooth_condition_types`,
`ALTER TYPE … ADD VALUE`, no table change, no data change):

| Existing | Added (v1.2) |
|---|---|
| caries, fracture, abscess, periodontitis, erosion, other | pulpitis, pulp_necrosis, periapical_lesion, root_caries, attrition, abrasion, abfraction, calculus, discoloration, resorption, retained_root |

**Bulk write (FR-030)** — no new table. One request creates N `tooth_conditions` rows (one per
distinct tooth of the chart) in one transaction:
`{ tooth_record_id, encounter_id | null, condition, severity, surfaces: [], description | null,
status: active, diagnosed_at: now }`; `dental_charts.last_updated_at` moves once. Validation:
1 ≤ distinct ids ≤ 52; every id a tooth record of the path's chart (else 404, nothing written);
encounter (if any) in progress for the chart's patient; patient active.

**Client-only derived shapes**:
- `LabelMode` = universal | fdi | palmer (device-local, key `dental.labelMode`).
- `RegionFilter` = upper | lower | ur | ul | ll | lr | anterior | posterior.
- `ChartSummary` = `{ present, missing, implant, impacted_unerupted, teeth_with_open,
  by_type: { condition, teeth }[] }` computed from the loaded teeth (open = active | monitoring).
