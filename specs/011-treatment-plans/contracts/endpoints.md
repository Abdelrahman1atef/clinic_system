# API Contract: Treatment Plans (011)

Base `/api/v1`, JWT on every route, standard envelope `{ status, message, data | error }`, messages via
`req.t()`. Money fields are strings with 2 decimals (`"350.00"`). Shapes: [data-model.md → Derived read
shapes](../data-model.md#derived-read-shapes). Permission column = `requirePermission(resource, action)`;
"approver" = Owner/Admin (research R6). All ids of another organisation → 404.

**Response shapes and the audit middleware (R11)**: plan routes return PlanDetail; phase routes return the
phase; item routes that create or update one item (`POST /treatment-phases/:id/procedures`,
`PUT /planned-procedures/:id`, `POST /planned-procedures/:id/complete`) return **ItemResult** =
PlannedProcedureView + `plan: { id, status, total_estimated, total_discount, total_final }`, so the
middleware records the item's own id and diffs item fields; the client reloads the plan after an item
write. `GET /treatment-plans/:id` is audited as a sensitive read (`read treatment_plan`).

## Plans

### `POST /treatment-plans` — `treatment_plans:write`

Body: `patient_id` (uuid, req), `title` (1–255, req), `description?`, `notes?`, `encounter_id?` (uuid),
`provider_id?` (uuid), `total_discount?` (≥ 0; 0 while empty).
→ 201 `messages.treatment_plan_created`, PlanDetail (`status: draft`, `plan_number: TP-00001`).
Errors: 404 patient/encounter; 409 `errors.patient_inactive`; 400 fields (`provider_id` →
`errors.providers_only`; `encounter_id` of another patient → `errors.encounter_patient_mismatch`;
non-provider caller without `provider_id` → `provider_id` required).

### `GET /treatment-plans` — `treatment_plans:read`

Query: `status` (comma list of `TreatmentPlanStatus`), `patient_id`, `provider_id`, `from`, `to`
(`YYYY-MM-DD`, on `created_at`), `skip`, `take` (≤ 100). Caller's branch, newest first.
→ 200 `{ items: PlanSummary[], total, skip, take }`.

### `GET /treatment-plans/:id` — `treatment_plans:read`

→ 200 PlanDetail (single query — SC-007). Receptionist (`summary` scope) receives the same shape (rule 16).
Recorded as a sensitive read (`read treatment_plan`, spec §17).

### `PUT /treatment-plans/:id` — `treatment_plans:write`

Body (all optional): `title`, `description`, `notes`, `provider_id`, `total_discount`.
Policy (R6): header fields on any non-terminal plan; `provider_id` (group `content`) draft or approver;
`total_discount` (group `prices`) draft, or approver on presented, bounded by `total_estimated` (409
`errors.plan_discount_exceeds_total`); locked on accepted/in_progress (409 `errors.plan_prices_locked`).
Completed/cancelled → 409 `errors.plan_not_editable` (`{{status}}`). → 200 PlanDetail.

### `POST /treatment-plans/:id/present` — `treatment_plans:write`

draft → presented; needs ≥ 1 non-cancelled item (409 `errors.plan_empty`). → 200 PlanDetail.

### `POST /treatment-plans/:id/accept` — `treatment_plans:write`

Body: `acknowledgment_method` (`verbal|signed`, req), `acknowledgment_note?` (≤ 500).
presented → accepted. When the plan amends another that is still presented/accepted/in_progress, closes
it in the same transaction (R10); an original already completed/cancelled is left untouched.
→ 200 PlanDetail (whose `superseded_items` lists open copies whose source item is completed — present on
every PlanDetail of an amendment) + `warnings: ['amendment_items_completed_on_original']` when that list
is non-empty.

### `POST /treatment-plans/:id/cancel` — `treatment_plans:write`

Body: `reason` (3–500, req). {draft, presented, accepted, in_progress} → cancelled; open items cancelled
(plan discount clamped, R8). → 200 PlanDetail. Invalid source state → 409 `errors.invalid_plan_transition`.

### `POST /treatment-plans/:id/amend` — `treatment_plans:write`

Source presented/accepted/in_progress (else 409 `errors.invalid_plan_transition`); no pending amendment
(409 `errors.plan_amendment_pending`, `details: { amendment_id }`); patient active.
→ 201 `messages.treatment_plan_amended`, PlanDetail of the new draft (`amends_plan_id` = source; copies
carry no `scheduled_date`).

### `GET /patients/:patientId/treatment-plans` — `treatment_plans:read`

Query: `linkable?=true`. Default → `{ items: PlanSummary[] }` ordered in_progress, accepted, presented,
draft, then completed, cancelled (newest first within a status). `linkable=true` → `{ items:
LinkablePlan[] }` (accepted/in_progress plans with ≥ 1 open item). Mounted before `/patients`.

## Phases

### `POST /treatment-plans/:id/phases` — `treatment_plans:write`

Body: `name` (req), `description?`. Draft: writer; presented/accepted/in_progress: approver (else 403
`errors.plan_change_needs_approval`); terminal → 409. → 201 `messages.treatment_phase_added`, phase.

### `PUT /treatment-phases/:id` — `treatment_plans:write`

Body: `name?`, `description?`, `sort_order?` (int ≥ 1). Same policy as adding. → 200 phase.

### `DELETE /treatment-phases/:id` — `treatment_plans:write`

Draft: soft-deletes the phase and its items (one audit `delete planned_procedure` record per cascaded
item; totals recomputed; refused with
`errors.plan_discount_exceeds_total` if the plan discount would exceed the new total). Non-draft: approver
and phase without items only (409 `errors.phase_not_empty`). → 200 `{ id }`.

## Planned procedures

### `POST /treatment-phases/:id/procedures` — `treatment_plans:write`

Body: `service_id?`, `name?` (req without service), `estimated_price?` (req without service, ≥ 0),
`discount?` (≥ 0), `tooth_number?`, `tooth_surfaces?` (string[]), `dental_kind?`, `provider_id?`,
`notes?`, `sort_order?`. Policy: draft writer; presented approver; accepted/in_progress approver (priced
once, then locked); terminal 409. Field errors: `errors.discount_exceeds_price`, `errors.surface_not_on_tooth`
(010 key), tooth range (`validation.invalid_value`, as 009), `errors.providers_only`, `errors.service_not_found`.
→ 201 `messages.planned_procedure_added`, ItemResult (item + plan summary with the new totals).

### `POST /treatment-phases/:id/procedures/bulk` — `treatment_plans:write` *(FR-027, P2 optional)*

Body: `service_id` (req), `tooth_numbers` (int[] of 1–32 entries, distinct, each passing `isValidToothNumber` — permanent or deciduous, req), `discount?`, `notes?`,
`provider_id?`. Draft plans only (409 `errors.plan_not_editable` otherwise). Whole tooth (no surfaces),
kind from the service. All-or-nothing; one audit record per item (4-segment path — R11).
→ 201 `messages.planned_procedures_added` (`{{count}}`), PlanDetail.

### `PUT /planned-procedures/:id` — `treatment_plans:write`

Body (optional): `service_id`, `name`, `estimated_price`, `discount`, `tooth_number` (nullable),
`tooth_surfaces`, `dental_kind`, `provider_id` (nullable), `scheduled_date` (`YYYY-MM-DD` | null),
`notes`, `sort_order`, `status` (only `cancelled`). Policy per field group and refusal mapping: research
R6 (`scheduled_date` on a draft/presented plan → 409 `errors.plan_not_editable` `{{status}}`; on a
non-open item, or cancelling a completed/cancelled item → 409 `errors.planned_procedure_not_open`).
Setting a date may move the plan to in_progress; cancelling may complete it; the plan-discount bound
follows research R8 (refused in draft/presented, clamped on accepted/in_progress). → 200 ItemResult.

### `DELETE /planned-procedures/:id` — `treatment_plans:write`

Draft plans only (soft delete; 409 `errors.plan_not_editable` otherwise — use `status: cancelled`).
Plan-discount bound as for phases. → 200 `{ id }`.

### `POST /planned-procedures/:id/complete` — `treatment_plans:write`

Body: `completed_date?` (≤ today, default today), `procedure_id?` (same patient, `completed`, not linked
to another item, from an encounter that is not cancelled — else 400 `errors.procedure_not_linkable`). Plan accepted/in_progress and item open (409
otherwise). Writes both link sides in one transaction (R3). → 200 ItemResult. The client UI completes
by date only; linking an existing procedure is available through the API (and happens automatically
from the encounter procedure form).

## Changes to existing endpoints

| Endpoint | Change |
|---|---|
| `POST /encounters/:id/procedures`, `PUT /procedures/:id` | No link, or an unchanged link (incl. cancelling / re-completing the procedure) → no plan permission needed and never refused because of the plan; an item that can no longer be completed leaves the link inert. A new/different link (any procedure status), or clearing an existing one, needs `treatment_plans:write`. A new link is validated by the plan before-hook (same patient; plan accepted/in_progress; item open; caller holds `treatment_plans:write` → else 403 `errors.plan_link_forbidden`; else 409 `errors.planned_procedure_not_linkable` with `details.reason` ∈ `other_patient \| plan_state \| not_open`, checked in that order; an unknown id → 404 `errors.planned_procedure_not_found`; on a cancelled encounter the link is inert — nothing is validated or completed). `treatment_plan_id` in the body is **ignored** and derived from the item. Saving completes the item; cancelling the procedure, clearing/changing the link, or re-completing re-runs the reconcile (R3/R4). `dental.kind` fallback order: chosen → stored → planned item kind → service kind → `other` (FR-018). |
| `POST /encounters/:id/cancel` | Reverts every item completed by a procedure of that encounter (FR-015): reopened to scheduled/planned, or — in a closed plan (cancelled, or an original whose amendment was accepted) — cancelled with the plan status unchanged. Response unchanged. |
| `GET /dental-charts/:id/teeth` | Each tooth gains `planned: PlannedToothItem[]` **only** for callers holding `treatment_plans:read` (key absent otherwise) — open items of presented/accepted/in_progress plans (R12). |
| `GET /patients/:id/timeline` | New type `treatment_plan` (title `timeline.treatment_plan`, params `{number,title}`, status, `ref.entity_type: treatment_plan`); present in `items` and `types` only for callers holding `treatment_plans:read` (R13). |

## New server translation keys (en + ar)

`errors.*`: `treatment_plan_not_found`, `treatment_phase_not_found`, `planned_procedure_not_found`,
`invalid_plan_transition`, `plan_not_editable` (`{{status}}`), `plan_change_needs_approval`, `plan_prices_locked`,
`plan_empty`, `plan_amendment_pending`, `plan_discount_exceeds_total`, `discount_exceeds_price`,
`phase_not_empty`, `planned_procedure_not_open`, `planned_procedure_not_linkable`, `plan_link_forbidden`,
`procedure_not_linkable`, `encounter_patient_mismatch`.
`messages.*`: `treatment_plan_created`, `treatment_plan_updated`, `treatment_plan_presented`,
`treatment_plan_accepted`, `treatment_plan_cancelled`, `treatment_plan_amended`, `treatment_phase_added`,
`treatment_phase_updated`, `treatment_phase_removed`, `planned_procedure_added`,
`planned_procedures_added`, `planned_procedure_updated`, `planned_procedure_removed`,
`planned_procedure_completed`. `fields.*`: `title`, `acknowledgment_method`, `acknowledgment_note`,
`estimated_price`, `tooth_surfaces`, `dental_kind`, `scheduled_date`, `completed_date`, `tooth_numbers`,
`total_discount`, `sort_order`, `reason` (reuse existing where present).

## RBAC replay additions (`tests/rbac/matrix.test.ts`)

17 routes (8 plan, 1 patient list, 3 phase, 5 planned-procedure), each with its `permission`;
fixtures: one draft plan with a phase and an item (write routes that would change state are replayed
against fresh fixtures or last, like the existing deletes).
