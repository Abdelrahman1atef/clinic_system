# Data model — 056 Treatment sessions

| Table | Column | Type | Notes |
|---|---|---|---|
| `treatment_plans` | `expected_session_count` | smallint NULL | CHECK 1–50; NULL = not estimated |
| `treatment_plans` | `session_count_reason` | text NULL | the latest reason (3–300 chars when given) |
| `treatment_plans` | `session_count_changed_at` / `_by` | timestamp / uuid NULL | `_by` is a plain user id (like `cancelled_by`) |
| `appointments` | `treatment_plan_id` | uuid NULL → `treatment_plans` ON DELETE SET NULL | index `(treatment_plan_id)` |
| `encounters` | `treatment_plan_id` | uuid NULL → `treatment_plans` ON DELETE SET NULL | index `(treatment_plan_id)` |
| enum `VisitCategory` | `treatment_session` | — | migration 1 (enum only) |
| enum `NoChargeReason` | `treatment_session` | — | migration 1; system reason |

**Migrations**: `<ts>_treatment_sessions_enum` (two `ALTER TYPE … ADD VALUE`), `<ts>_treatment_sessions` (columns, CHECK, FKs, indexes,
data step: `encounters.treatment_plan_id` = the single plan of the visit's live procedures; appointments untouched). Rollback file for the
second only (an enum value cannot be dropped — the rollback leaves the two values unused; documented).

**Computed (not stored)**: a plan's `sessions` list and every `Session k of N` label (FR-003).

**State**: no new state machine. Session state = the appointment's / encounter's own: Booked, In progress, Completed, Cancelled, No-show.

**Validation**: `treatment_plan_id` on an appointment / encounter must be a plan of the same patient, Accepted or In-progress; unlinking a
visit is refused while it has procedures of that plan; raising `expected_session_count` on an Accepted / In-progress plan needs a reason.

**Tenant tables**: columns on existing classified tables — no `tenant-tables.ts` change.


## Owner review 2026-10-31 (additions)

| Item | Change |
|---|---|
| enum `VisitCategory` | `+ pending_classification` (in `20261031100000_treatment_sessions_enum`, with `treatment_session`) |
| `appointments.visit_category`, `encounters.visit_category` | may hold `pending_classification` until the doctor classifies the visit |
| API | `PUT /encounters/:id/classification`; `GET /encounters/:id/consultation` + `session` |
