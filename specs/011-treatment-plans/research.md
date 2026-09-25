# Research: Treatment Plans (011)

Feature [spec.md](./spec.md) · MVP spec §11 (**v1.3**, amended 2026-09-24 before this plan — constitution I) ·
decisions R1–R18. Every "NEEDS CLARIFICATION" of the Technical Context is resolved here; the five
product questions were settled in the spec's *Clarifications* session.

---

## R1 — Module layout

**Decision**: one new server module `server/src/modules/treatment-plan/` —
`treatment-plan.{routes,controller,service,repository,validator,constants,hooks,timeline}.ts` — exporting
four routers from the routes file (`planRoutes` → `/treatment-plans`, `phaseRoutes` → `/treatment-phases`,
`plannedProcedureRoutes` → `/planned-procedures`, `patientPlanRoutes` → `/patients/:patientId/treatment-plans`),
mounted in `app.ts` with literal prefixes (the auth-matrix test discovers mounts by regex); the patient
sub-router is mounted **before** `/api/v1/patients`, like `dental-chart`. Hooks and the timeline source
register by side-effect import from the routes file (the 009/010 pattern).

**Rationale**: matches the singular module names (`encounter`, `dental`) and the layering test
(`routes, controller, service, repository, validator` required; Prisma values only in repository/constants).

**Alternatives**: three modules (plan/phase/item) — rejected: one aggregate, one transaction boundary.

## R2 — Extending the clinical plugin seam (`shared/clinical-hooks.ts`)

**Decision** (full contract in [contracts/clinical-hooks.md](./contracts/clinical-hooks.md)):

- `ProcedureContext` gains `planned_procedure_id` and `treatment_plan_id`; `EncounterContext` gains
  `encounter_date` (the completion date of a linked item, spec US3-1).
- `beforeProcedureSave` receives the requested `planned_procedure_id` and may **return derivations**
  `{ treatment_plan_id?: string | null; planned_kind?: DentalProcedureKind | null }`;
  `runBeforeProcedureSave` merges and returns them. The encounter service writes `treatment_plan_id`
  **only** from the derivations (the client-sent value is ignored — FR-014) and passes `derived` to the
  after-hooks.
- `onProcedureSaved` receives `previous?: ProcedureContext` (the row before an update) and `derived`.
- New after-hook `onEncounterCancelled({ actor, encounter })`, called by `cancelEncounter` after the
  status write (catch + log, like the other after-hooks).

**Rationale**: keeps the 010 rule "encounter and feature modules never import each other" (R1 of 010);
the before-hook is the only place that may refuse the write (nothing persisted yet), so every refusal of
spec US3-3/US3-9 happens there; the dental after-hook reads `derived.planned_kind` to implement FR-018
without importing the plan module.

**Alternatives**: plan module imports the encounter repository — rejected (reverse dependency, breaks
the seam); a DB trigger — rejected (business rules belong in services, constitution VI).

## R3 — Source of truth for the procedure ↔ planned-item link

**Decision**: `planned_procedures.procedure_id` (**unique**) is authoritative for "this item was completed
by that procedure". `procedures.planned_procedure_id` records the doctor's request and is kept as history;
`procedures.treatment_plan_id` is derived from the item. Both procedure columns become real foreign keys
(`ON DELETE SET NULL`, indexed) in this feature's migration, which first nulls any values stored since 009
(no plan rows can exist yet, so any stored UUID is dangling).

- **Complete** (after-hook): procedure `completed` with a `planned_procedure_id` whose item is open →
  item `completed`, `procedure_id` = procedure, `completed_date` = `encounter_date`.
- **Revert** (FR-015): an item whose `procedure_id` is the procedure is reopened when the procedure is
  cancelled, its `planned_procedure_id` changes/clears, or its encounter is cancelled — **except** in a
  closed plan, where the item becomes `cancelled` and the plan status is left alone (FR-015 exception).
  `isClosedPlan(plan)` = status `cancelled`, **or** the plan has any amendment with `accepted_at` set —
  whatever that amendment's status is now, and even if the original had completed on its own before
  (its work now lives in the amendment; reopening it would create two live plans for the same work).
- **Manual complete with a procedure** (`POST /planned-procedures/:id/complete { procedure_id }`): the
  procedure must belong to the same patient, be `completed`, be unlinked, **and belong to an encounter
  that is not cancelled** (else 400 `errors.procedure_not_linkable`); both sides are written in one
  repository transaction so the encounter UI shows the link.
- **Link permission** (FR-014): a save with no link, or with the link unchanged (including cancelling
  and re-completing the procedure), needs no plan permission and is never refused because of the plan;
  setting a new/different link (on any procedure status) or clearing an existing one needs
  `treatment_plans:write` (403 `errors.plan_link_forbidden`) and the new link is fully validated. The
  revert on cancel is a consequence, audited as automatic.
- A status-only update `cancelled → completed` keeps the (unchanged) link: no plan permission is needed
  and nothing is refused; the reconcile completes the item only if it is still linkable (plan
  accepted/in_progress, item open, encounter not cancelled) — otherwise the link stays **inert**.
- **Cancelled encounters never complete items** (M3): the before-hook returns
  `{ treatment_plan_id: <existing> }` without validation or completion when `encounter.status ===
  'cancelled'`, and the reconcile only completes when the encounter is not cancelled (a status-only
  update is allowed on any encounter by 009, so this guard is required).

**Rationale**: one authoritative column makes "is this item open?" and "is it already linked?" the same
question (the item is open ⇔ `procedure_id IS NULL` and status planned/scheduled; a completed item *is*
the linked one), and makes the reconcile idempotent (R4). Refusal reasons are therefore three, checked
in order: `other_patient` → `plan_state` → `not_open`.

## R4 — Reconcile algorithm and transactions

**Decision**: the plan module's `onProcedureSaved` / `onEncounterCancelled` call one idempotent service
function `reconcileProcedureLink(procedure, previous, derived, encounter)`; every plan-side change
(item status, phase statuses, plan status, totals) runs inside **one repository `$transaction`** that first
locks the plan row (`SELECT … FOR UPDATE` via `$queryRaw`) and then recomputes from the persisted items.
The encounter module stays transaction-free (unchanged); the procedure row is committed before the
after-hook runs, as for dental.

**Rationale**: two procedures completing two items of one plan concurrently must not both see "one item
left" (lost auto-completion); the row lock serialises recomputation per plan. Recomputing from persisted
state (not from deltas) makes a failed after-hook self-healing on the next write of that procedure — the
010 R1 contract.

**Alternatives**: optimistic `updated_at` versioning — rejected (the hook cannot retry the user's request).

## R5 — State machines as data

**Decision** (`treatment-plan.constants.ts`):

- `PLAN_TRANSITIONS` — manual edges only: `draft→presented`, `presented→accepted`,
  `{draft,presented,accepted,in_progress}→cancelled`, guarded by `assertPlanTransition(from, to)`.
  Automatic edges live in one pure function `derivePlanStatus(status, items, { closed })` →
  `accepted→in_progress` (first item scheduled/completed), `in_progress→completed` (≥1 completed and all
  non-cancelled completed), and the v1.3 correction `completed→in_progress`; with `closed: true`
  (`isClosedPlan`: cancelled, or an original with an amendment whose `accepted_at` is set — R3) it never
  changes the status.
- `derivePhaseStatus(items)` — FR-007.
- `ITEM_TRANSITIONS` + `assertItemTransition(from, to, { correction })` — normal edges
  `planned→scheduled`, `scheduled→planned`, `planned|scheduled→completed`, `planned|scheduled→cancelled`;
  correction-only edges (FR-015) `completed→planned|scheduled` and `completed→cancelled` (closed plans).
  `cancelled` is terminal. Every item status **change** in the service goes through the guard; a write
  that leaves the status the same (e.g. rescheduling a `scheduled` item to another date) is not a
  transition and does not call it.

Unit tests enumerate every valid edge and reject every other pair of **different** statuses for plans
**and items** (constitution IX; §18 "Planned Proc.").

## R6 — Change control (rule 8 / rule 12)

**Decision**: a pure policy `editPolicy(planStatus, isApprover, op)` (`op` = `create | update`, whether
the item is being added or changed) returns which field groups may change:
`header` (plan title, description, notes), `itemNotes`, `itemProvider` (item's assigned provider),
`schedule` (item scheduled date), `content` (add/cancel/re-target items — service, name, tooth, surfaces,
kind —, adding/renaming/re-ordering phases, the plan's provider), `prices` (item estimated price/discount,
plan discount), `removeItem` (DELETE of an item), `removePhase` (DELETE of a phase).

| Plan status | Writer | Owner/Admin (approver) |
|---|---|---|
| draft | header, itemNotes, itemProvider, content, prices, removeItem, removePhase | same |
| presented | header, itemNotes | + itemProvider, content, prices, removePhase (empty phases only) |
| accepted / in_progress | header, itemNotes, itemProvider, schedule | + content, removePhase (empty only), and `prices` **only with `op = create`** (a new item is priced once; existing items and the plan discount stay **locked**) |
| completed / cancelled | none (read-only) | none |

`schedule` exists only on accepted/in_progress plans (US3-4), for everyone. "Approver" = holds the
`owner` or `admin` system role. The private `OVERRIDE_ROLES` / `canOverride` of `appointment.service.ts`
move to `permissionService.isApprover(userId)` and both modules use it (constitution VI).

**Refusal mapping** (one per case):

| Case | Response |
|---|---|
| group allowed for approvers but caller is a writer (incl. `removePhase` outside draft) | 403 `errors.plan_change_needs_approval` |
| `prices` with `op = update`, or the plan discount, on an accepted/in_progress plan | 409 `errors.plan_prices_locked` |
| group not allowed for anyone in this status (incl. `schedule` on draft/presented, anything on completed/cancelled, `removeItem` outside draft) | 409 `errors.plan_not_editable` with `{{status}}` (the plan's current status — US2-3) |
| `removePhase` outside draft by an approver on a phase that still holds items | 409 `errors.phase_not_empty` |
| item not open (schedule, cancel, complete a completed/cancelled item) | 409 `errors.planned_procedure_not_open` |

## R7 — Money

**Decision**: money stays plain JS numbers rounded to 2 dp, stored in `Decimal(10,2)`, serialised as
`"350.00"` strings — the 009 convention. The rounding/serialising helpers used by `encounter.service.ts`
(`Math.round(x*100)/100`, `toFixed(2)`) move to `shared/money.ts` (`roundMoney`, `money`) and both modules
import them. `discount` is an absolute amount.

## R8 — Totals are persisted and recomputed in the same transaction

**Decision**: `total_estimated = Σ final_price` of non-cancelled, non-deleted items;
`total_final = total_estimated − total_discount`; recomputed by the repository inside every transaction
that touches items or the plan discount (R4 lock). Guards: item `0 ≤ discount ≤ estimated_price`
(`errors.discount_exceeds_price`); plan `0 ≤ total_discount ≤ total_estimated`, so `total_final ≥ 0`
always. Per path (FR-005):

| Path | Bound broken → |
|---|---|
| explicit plan-discount change; item price lowered or item discount raised; item removed or cancelled in a **draft/presented** plan | refused, 409 `errors.plan_discount_exceeds_total` (the user can lower the discount first) |
| item cancelled in an **accepted/in_progress** plan (discount locked); cascades (plan cancel, amendment closure, FR-015 exception cancelling an item) | `recompute` sets `total_discount = total_estimated` (clamp) and records an automatic audit entry (`description: discount-clamped`) |

`recompute(tx, planId, { clampDiscount })` therefore takes a flag; explicit draft/presented paths check
the bound before writing instead.

**Rationale**: list pages sort/filter by totals without aggregating; SC-003 is checked after every write.

## R9 — Plan numbering

**Decision**: `nextSequence(organization_id, 'treatment_plans')`, `TP-` + 5-digit zero pad
(`PLAN_NUMBER_PREFIX`, `PLAN_NUMBER_WIDTH`), column `plan_number @unique` — MVP §11 ("Unique") taken
literally and the same pattern as `patient_number` / `encounter_number`.

**Known limitation (shared with patients and encounters)**: counters are per organisation but the column
is globally unique, so a second organisation's first number would collide. Harmless for the
single-organisation MVP; recorded in `docs/status-report.md` §5 as a follow-up for all three numbers
(per-organisation uniqueness needs an `organization_id` column or a spec change), not fixed piecemeal here.

## R10 — Amendments (rule 14)

**Decision**: `POST /treatment-plans/:id/amend` (writer; original presented/accepted/in_progress; no
pending amendment → else 409 `errors.plan_amendment_pending` with the pending id in `details`) copies in
one transaction: header fields (title, description, notes, provider, patient, branch, origin encounter),
phases (non-deleted, same order) and open items (all attributes except status/link/completion **and
`scheduled_date`** — copies start `planned`, keeping the "date ⇔ scheduled, accepted/in_progress only"
invariant; each copy gets `source_planned_procedure_id`). Acceptance of a plan with `amends_plan_id` runs,
in the same transaction: **if the original is still presented/accepted/in_progress** (locked first),
cancel its open items (discount clamped, R8), close it (`completed` if ≥1 completed item, else
`cancelled` with `cancelled_at`); an original already completed or cancelled is left untouched. A pending
amendment is unaffected by what happens to its original. `superseded_items` (open copies whose source item
is completed) is computed **on every PlanDetail read** of an amendment (the include loads each copy's
source status), and the accept response adds `warnings: ['amendment_items_completed_on_original']` when
non-empty. The original's detail shows `amended_by`: the amendment whose `accepted_at` is set, if any
(kept even if that amendment is later cancelled, since it is what closed the original — R3), otherwise the
newest pending amendment.

## R11 — Audit (spec §17, constitution VII)

**Decision**:

- Registry gains `treatment-plans` (`treatmentPlan`, **`sensitiveRead: true`** — a plan is a patient
  record carrying financial data, spec §17 / constitution VII, like `encounters`), `treatment-phases`
  (`treatmentPhase`, `false`), `planned-procedures` (`plannedProcedure`, `false`).
- Response shapes must fit the middleware, which takes a created entity's id from `data.id` and diffs an
  update against `data`: plan routes return PlanDetail, phase routes the phase, and item routes
  (create, update, complete) **the item** plus a `plan` summary (`id, status, total_estimated,
  total_discount, total_final`) — never the whole plan, which would record the plan's id as the new
  item and diff an item snapshot against plan fields.
- `AuditedResource` gains an optional **parent-scoped** `nested` map consulted before the global
  sub-route lookup in `resolveRoute`, so `POST /treatment-plans/:id/phases` records a `treatment_phase`
  create, `POST /treatment-phases/:id/procedures` a `planned_procedure` create (without it, the global
  `procedures` entry would mis-record it as an encounter `procedure`), and `POST /treatment-plans/:id/amend`
  a `treatment_plan` create. `present` / `accept` / `cancel` / `complete` remain "POST on a sub-path of a
  record = update with snapshot + diff".
- Side effects not visible to the middleware are recorded with `auditService.record` (010 R11 pattern):
  automatic plan/phase/item status changes from the encounter hooks, cascades (cancel plan → items,
  draft phase removal → its items, amendment closure, discount clamp), the correction transition, the bulk
  endpoint (4-segment path, one record per item), and the procedure columns written by a manual complete.
- **Diff normalisation fix (H4)**: `audit.service.ts` compares a Prisma `Decimal` snapshot against the
  API's `"350.00"` strings as `"350"` ≠ `"350.00"`, and a `Date` against a `YYYY-MM-DD` string by full ISO
  timestamp — both report unchanged values as changes (already true for 009 procedure updates). `same()`
  becomes value-aware: Decimal vs number/string → numeric equality; Date vs 10-character date string →
  compare the date part. The stored `before`/`after` values stay as today. Covered by an audit unit test
  and by T022's "only changed fields" assertion.

## R12 — Planned work on the dental chart (FR-024, rule 11)

**Decision**: a tiny shared registry `shared/planned-work.ts` (`registerPlannedWorkSource`,
`loadPlannedWork(patientId, organizationId)`), registered by the plan module; `dental.service
listTeethForChart` asks `permissionService.effectivePermissions(actor.id)` for `treatment_plans:read` and,
only then, attaches `planned: PlannedToothItem[]` to every serialised tooth (grouped by `tooth_number`).
Callers without the grant get no `planned` key at all. No new endpoint.

**Rationale**: dental does not import the plan module (same seam idea as R2); the permission check is
server-side as rule 11 requires.

**Alternatives**: a separate `GET /dental-charts/:id/planned` — rejected (new endpoint, one more request
per chart view); client-side merge from `/patients/:id/treatment-plans` — rejected (rule 11 puts the data
on the chart response).

## R13 — Timeline source with a permission gate (FR-023)

**Decision**: `TimelineSource` gains optional `permission?: string` (`'treatment_plans:read'`);
`patientTimeline` receives the caller's effective permission keys and filters both the loaded sources and
the returned `types`. Existing sources declare none → unchanged behaviour (FR-031). The plan source emits
one item per plan: `title_key: 'timeline.treatment_plan'`, params `{ number, title }`, `status`, date =
`created_at`, `ref { entity_type: 'treatment_plan', id }`. Plan writes call `invalidatePatient`.

## R14 — Reading endpoints for the UI

**Decision**: `GET /treatment-plans/:id` returns the whole aggregate in one query (plan + patient summary
+ provider + origin encounter number + phases → items with service/provider names + `amends` /
`amended_by` summaries) — SC-007. Scoping (constitution VIII): single-record reads and writes by
organisation (`branch.organization_id`, like `getEncounter`); lists by the caller's branch. `GET /patients/:patientId/treatment-plans` returns summaries with
`progress { completed, total }`; with `?linkable=true` it returns only accepted/in-progress plans and
embeds their **open** items — the encounter plan picker's single request. The branch list
`GET /treatment-plans` filters by the caller's branch, `status` (comma list), `patient_id`,
`provider_id`, `from`/`to` (creation date), paginated `{ items, total, skip, take }`.

## R15 — Validation details

- `tooth_number` / `tooth_surfaces`: `shared/teeth.ts` (`isValidToothNumber`, `surfacesFor`); surfaces
  deduplicated; `dental_kind` ∈ `DentalProcedureKind`, forced to `null` when no tooth.
- `provider_id` (plan and item): active user of the organisation with `is_provider = true`
  (field error `errors.providers_only`, as 009's provider reassignment).
- `encounter_id` on create: same organisation and patient, not cancelled.
- `scheduled_date`: `YYYY-MM-DD` (`shared/time.parseDate`), may be in the past (back-dated scheduling);
  `completed_date` not in the future.
- Inactive/deceased patient: create and amend → 409 `errors.patient_inactive` (existing key); every other
  operation on existing plans stays allowed (spec edge case — new visits are already blocked by 009).
- Money: `isFloat({ min: 0 })` inline, as 009.

## R16 — Client structure

**Decision**: `api/treatment-plans.ts` (types + `list, get, create, update, present, accept, cancel,
amend, addPhase, updatePhase, removePhase, addItem, addItemsForTeeth, updateItem, removeItem,
completeItem, listForPatient`); pages `TreatmentPlans.tsx` (list) and `TreatmentPlan.tsx` (detail);
feature components in `components/treatment-plans/` (`PlanFormDialog`, `PhaseDialog`,
`PlannedProcedureDialog`, `AcceptPlanDialog`, `CancelPlanDialog`, `CompleteItemDialog`,
`PatientPlansSection`, `EncounterPlansCard`, `PlanTeethDialog`, `status.ts` — badge variants + a mirror of
the edit policy for showing actions). Sidebar entry *Treatment plans* (`ClipboardList`,
`treatment_plans:read`); routes guarded by `RequirePermission`. **No new UI primitive**: the
Existing/Planned/Both selector reuses the region-filter pattern (`Button size="sm"`, primary/secondary,
`aria-pressed`). Dialogs never stack (Modal limitation): the procedure dialog's plan picker is an inline
`Select`, and `DentalChartSection` takes an explicit `allowPlan` prop (true on the patient profile, false
inside the encounter's chart modal, whatever the encounter's state) for the *Plan procedure* action.
Provider options come from `GET /providers`, which requires `appointments:read`: writers (owner, admin,
doctor) hold it; on the list page the provider filter is shown only when `can('appointments','read')`
(accountants and custom roles without it see the other filters).

## R17 — Planned drawing on the odontogram

**Decision** (full contract in [contracts/odontogram-planned.md](./contracts/odontogram-planned.md)):
a new pure helper `plannedWorkOf(tooth)` in `components/dental/work.ts` (not `workOf()` directly: on a
missing tooth `workOf` keeps only a pontic, which would hide the common "implant planned on an extracted
tooth", and it treats `extraction` as generic). `plannedWorkOf` reuses the fill/ring/veneer/pulp/bridge
rules for present teeth, keeps **implant (ring) and pontic** on missing teeth, returns
`extraction: true` for a planned extraction (drawn as a cross, never also as the marker), and sets
`marker` **per kind**: whenever at least one planned item has a kind with no shape (scaling, other,
none), even if other items on the tooth have shapes (a planned crown + scaling shows the ring and the
marker). This deliberately differs from `workOf`'s existing-work `generic`, which only marks teeth with
no drawn work at all. Drawn as an extra layer after existing-work
marks and before the generic marker: dashed `stroke-primary` (`strokeDasharray "4 3"`), light fills
`fill-primary-light`, dashed `stroke-primary` connectors from `bridgeConnectors()` over planned bridge
units. Impacted/unerupted keep the neutral `stroke-text-faint` dash `6 5` — different colour and rhythm.
View selector state in `localStorage` key `dental.workView` (`existing | planned | both`, default `both`,
try/catch like `dental.labelMode`); legend gains `planned` **only when the caller may read plans**
(`Odontogram` prop `showPlanned`); the SVG `<title>` tooltip gains the planned kinds (no links — a
`<title>` cannot hold them); `ToothPanel` gains a *Planned work* card with the item list and plan links. All token utilities — `tokens.test.ts` stays green.

## R18 — Test strategy

- **Server** (`server/tests/treatment-plans/`, Redis required): `state-machine.test.ts` (pure, every
  edge of R5 + `editPolicy` table), `plans.test.ts` (create/number concurrency/list/filters/detail/patient
  list), `items.test.ts` (phases + items, totals, validation, draft removal), `lifecycle.test.ts`
  (present/accept/cancel, approval and price lock), `link.test.ts` (encounter procedure link, refusals,
  kind order, revert on cancel/unlink/encounter cancel, manual complete, concurrency of two completions),
  `amend.test.ts`, `chart.test.ts` (planned per tooth + permission), `bulk.test.ts`, `timeline.test.ts`;
  `tests/rbac/matrix.test.ts` + 17 routes; `tests/dental/registry.test.ts` for the new entity types;
  `tests/audit/*` resolver test for the `nested` map.
- **Client**: `test/pages/{TreatmentPlans,TreatmentPlan}.test.tsx`,
  `test/components/treatment-plans/*.test.tsx`, extended `Odontogram`, `DentalChartSection`,
  `Encounter` (plan picker), `PatientProfile` (section + timeline item) tests; locale parity.
