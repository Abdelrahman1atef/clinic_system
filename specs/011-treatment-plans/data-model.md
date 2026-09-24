# Data Model: Treatment Plans (011)

Feature [spec.md](./spec.md) · MVP spec §11 v1.3, §19 v1.3 · research [R3–R10](./research.md)

One migration `<ts>_treatment_plans` (created with `npm run prisma:migrate -- --name treatment_plans`):
3 tables, 4 enums, the §19 v1.3 indexes, FK constraints on the two reserved `procedures` columns (after
nulling any value stored since 009 — R3). Conventions: UUID PKs, `snake_case` plural tables via `@@map`,
`Decimal(10,2)` money, `created_at`/`updated_at` everywhere, soft delete with `deleted_at` (constitution
VIII).

## Enums (Prisma, values lower-case like the existing enums)

| Enum | Values | Source |
|---|---|---|
| `TreatmentPlanStatus` | draft, presented, accepted, in_progress, completed, cancelled | §11 TreatmentPlan.status |
| `TreatmentPhaseStatus` | pending, in_progress, completed | §11 TreatmentPhase.status |
| `PlannedProcedureStatus` | planned, scheduled, completed, cancelled | §11 PlannedProcedure.status |
| `AcknowledgmentMethod` | verbal, signed | §11 v1.3 `acknowledgment_method` |

`DentalProcedureKind` (010) is reused for `planned_procedures.dental_kind`.

## `treatment_plans` — TreatmentPlan

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| branch_id | uuid FK → branches | caller's branch at creation |
| patient_id | uuid FK → patients | patient `active` at create/amend (`errors.patient_inactive`) |
| provider_id | uuid FK → users | a provider of the org; defaults to the creator when they are a provider, else required |
| encounter_id | uuid? FK → encounters | same org + patient, not cancelled |
| plan_number | varchar(20) **unique** | `TP-` + 5 digits from `nextSequence(org,'treatment_plans')` (R9; globally unique like patient/encounter numbers — known multi-organisation limitation, R9) |
| title | varchar(255) | required |
| description | text? | |
| status | `TreatmentPlanStatus` default `draft` | R5 |
| total_estimated | decimal(10,2) default 0 | Σ `final_price` of non-cancelled, non-deleted items (R8) |
| total_discount | decimal(10,2) default 0 | 0 ≤ x ≤ total_estimated; locked on accepted/in_progress except the automatic clamp when cancellations lower the total (R8) |
| total_final | decimal(10,2) default 0 | total_estimated − total_discount |
| notes | text? | |
| presented_at | timestamptz? | set on present |
| accepted_at | timestamptz? | set on accept |
| acknowledgment_method | `AcknowledgmentMethod`? | required by accept |
| acknowledgment_note | text? | ≤ 500 chars (validator) — §11 v1.3 types it Text |
| completed_at | timestamptz? | set by auto-completion; cleared by the correction (FR-015) |
| cancelled_at | timestamptz? | set on cancel / amendment closure (no completed item) |
| cancel_reason | text? | required 3–500 chars (validator) on `POST …/cancel`; null on amendment closure — §11 v1.3 types it Text |
| amends_plan_id | uuid? FK → treatment_plans (self, `ON DELETE RESTRICT`) | set by `amend` only |
| created_at / updated_at | timestamptz | |

(No `created_by` column: §11 names `provider_id` "Created by", and the creating user is in the audit log.)

Indexes: `(patient_id, status)`, `(branch_id, status, created_at)` (§19 v1.3), `(amends_plan_id)`,
`(provider_id)`, unique `plan_number`.

Relations: `branch`, `patient`, `provider` (`User @relation("TreatmentPlanProvider")`), `encounter?`, `amends?` / `amendments[]` (`"TreatmentPlanAmendment"`),
`phases[]`, `procedures Procedure[]` (via `procedures.treatment_plan_id`).

## `treatment_phases` — TreatmentPhase

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| treatment_plan_id | uuid FK → treatment_plans | |
| phase_number | int | max(existing incl. deleted) + 1 at creation; never renumbered |
| name | varchar(255) | required |
| description | text? | |
| status | `TreatmentPhaseStatus` default `pending` | derived (FR-007), never written by clients |
| sort_order | int | default = phase_number; re-orderable |
| created_at / updated_at | timestamptz | v1.3 |
| deleted_at | timestamptz? | v1.3 soft delete (draft: with its items; non-draft: only when empty) |

Index: `(treatment_plan_id, sort_order)`.

## `planned_procedures` — PlannedProcedure

| Column | Type | Rules |
|---|---|---|
| id | uuid PK | |
| treatment_phase_id | uuid FK → treatment_phases | |
| service_id | uuid? FK → services | v1.3 optional; same branch; name/price/kind default from it (FR-004) |
| provider_id | uuid? FK → users | a provider of the org |
| tooth_number | int? | `isValidToothNumber` (1–32, 51–55/61–65/71–75/81–85) |
| tooth_surfaces | text[] default `{}` | ⊆ `surfacesFor(tooth)`, deduplicated; empty when no tooth |
| dental_kind | `DentalProcedureKind`? | null when no tooth |
| name | varchar(255) | required (from service or body) |
| estimated_price | decimal(10,2) | required (from service or body), ≥ 0 |
| discount | decimal(10,2) default 0 | 0 ≤ discount ≤ estimated_price |
| final_price | decimal(10,2) | estimated_price − discount |
| status | `PlannedProcedureStatus` default `planned` | R5 |
| scheduled_date | date? | set → `scheduled`, cleared → `planned` (accepted / in_progress plans only; never copied by an amendment) |
| completed_date | date? | encounter date, or manual date ≤ today |
| procedure_id | uuid? FK → procedures **unique** | authoritative link (R3) |
| notes | text? | |
| sort_order | int | default max + 1 within the phase |
| source_planned_procedure_id | uuid? FK → planned_procedures (self) | on amendment copies (R10) |
| created_at / updated_at | timestamptz | |
| deleted_at | timestamptz? | v1.3 soft delete (draft plans only) |

Indexes: `(treatment_phase_id, sort_order)` (§19 v1.3), unique `(procedure_id)`, `(tooth_number)` is not
needed — planned work is loaded per patient through the plan (R12).

## Touch points on existing models

| Model | Change |
|---|---|
| `Procedure` | `treatment_plan_id` → FK `treatment_plans` (`ON DELETE SET NULL`) + index; `planned_procedure_id` → FK `planned_procedures` (`ON DELETE SET NULL`) + index; relations `treatment_plan?`, `planned_procedure?` (`"ProcedurePlannedRequest"`), back-relation `completes_planned PlannedProcedure?` (`"PlannedProcedureCompletedBy"`) |
| `Patient`, `Branch`, `Encounter`, `Service` | back-relations `treatment_plans[]` / `planned_procedures[]` |
| `User` | named back-relations for plan provider and item provider |
| `sequence_counters` | new counter name `treatment_plans` (row created on first use) |

## State transitions

### Plan (R5; MVP §11 v1.3)

| From | To | Trigger | Side effects |
|---|---|---|---|
| draft | presented | `POST …/present` (≥1 non-cancelled item) | `presented_at` |
| presented | accepted | `POST …/accept` (acknowledgment) | `accepted_at`, acknowledgment; if `amends_plan_id` and the original is still presented/accepted/in_progress → close the original (R10); an already completed/cancelled original is left as it is |
| accepted | in_progress | automatic: an item scheduled or completed | audited as automatic |
| in_progress | completed | automatic: ≥1 completed and all non-cancelled completed | `completed_at` |
| accepted | completed | never directly — passes through in_progress in the same transaction | |
| completed | in_progress | automatic correction (FR-015, rule 15) — **not** for a closed plan (an original with an amendment whose `accepted_at` is set) | clears `completed_at` |
| draft/presented/accepted/in_progress | cancelled | `POST …/cancel` (reason) or amendment closure | `cancelled_at`, reason; open items → cancelled; `total_discount` clamped to the new `total_estimated` when needed (R8, audited) |

Every other pair → 409 `errors.invalid_plan_transition` (`{{from}}`, `{{to}}`).

### Phase (derived, FR-007)

`completed` if ≥1 completed item and all non-cancelled items completed; else `in_progress` if any item
scheduled/completed; else `pending`. Recomputed with the plan in the same transaction.

### Planned procedure

| From | To | Trigger |
|---|---|---|
| planned | scheduled | `scheduled_date` set (accepted/in_progress plan) |
| scheduled | planned | `scheduled_date` cleared |
| planned/scheduled | completed | linked procedure saved (hook) or `POST …/complete` |
| planned/scheduled | cancelled | `PUT { status: 'cancelled' }` (approver on non-draft), plan cancel, amendment closure |
| completed | scheduled/planned | correction (FR-015) — scheduled when a date exists |
| completed | cancelled | correction in a **closed** plan (cancelled, or an original with an amendment whose `accepted_at` is set) — FR-015 exception |
| cancelled | — | terminal |

Guarded by `ITEM_TRANSITIONS` / `assertItemTransition(from, to, { correction })` (research R5); the
correction-only edges are refused unless `correction: true`. The guard runs only when the status
changes — rescheduling a `scheduled` item (new date, same status) is not a transition.

## Derived read shapes

- **PlanSummary** (list, patient list, timeline): id, plan_number, title, status, patient {id, name,
  patient_number}, provider {id, name}, totals (strings), `progress { completed, total }` (non-cancelled
  items), created_at, presented_at, accepted_at, completed_at, cancelled_at, amends_plan_id.
- **PlanDetail**: PlanSummary + description, notes, acknowledgment, cancel_reason, encounter {id,
  encounter_number}?, `amends` / `amended_by` {id, plan_number, status, accepted_at}? (`amended_by` = the accepted amendment
  if any, else the newest pending one — R10), `phases[]` (id, phase_number,
  name, description, status, sort_order, `procedures[]` = PlannedProcedureView), `superseded_items: string[]`
  (on an amendment: ids of its open copies whose source item is completed — computed on every read; `[]`
  otherwise).
- **PlannedProcedureView**: all columns (money as strings) + service {id, name}?, provider {id, name}?,
  procedure {id, encounter_id, encounter_number}?.
- **ItemResult** (item create / update / complete responses): PlannedProcedureView + `plan { id, status,
  total_estimated, total_discount, total_final }` — the item's own `id` at the top level so the audit
  middleware records the right entity (R11).
- **LinkablePlan** (`?linkable=true`): PlanSummary + `open_items[]` (PlannedProcedureView of planned /
  scheduled items).
- **PlannedToothItem** (dental teeth response, R12): `{ id, plan_id, plan_number, name, dental_kind,
  surfaces, status, scheduled_date }`.
