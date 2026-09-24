# Tasks: Treatment Plans

**Input**: `/specs/011-treatment-plans/`: [spec.md](./spec.md), [plan.md](./plan.md),
[research.md](./research.md) (R1–R18), [data-model.md](./data-model.md),
[contracts/endpoints.md](./contracts/endpoints.md), [contracts/clinical-hooks.md](./contracts/clinical-hooks.md),
[contracts/odontogram-planned.md](./contracts/odontogram-planned.md), [quickstart.md](./quickstart.md)

**Tests**: required. Constitution IX gates the feature (every state machine edge, every §21 Treatment Plan
edge case, and acceptance criteria as tests). SC-002/SC-003/SC-004/SC-006/SC-007 are checked by server
tests, and SC-008 by the locale parity guards.

**Format**: `- [ ] TID [P?] [Story?] description with file path`. `[P]` = different files, no unfinished dependency.

---

## Phase 1: Setup (shared infrastructure)

- [X] T001 Mark the four Phase 3 items in `phases.md` (lines 63–66: "Treatment Plan CRUD", "Treatment phases & planned procedures", "Treatment plan state machine", "Link procedures to planned procedures") as in progress for `011-treatment-plans` (replace the "specified" note), before any code change (constitution II)
- [X] T002 Add to `server/prisma/schema.prisma`, per data-model.md:
  - **Enums**: `TreatmentPlanStatus` (`draft|presented|accepted|in_progress|completed|cancelled`), `TreatmentPhaseStatus` (`pending|in_progress|completed`), `PlannedProcedureStatus` (`planned|scheduled|completed|cancelled`), `AcknowledgmentMethod` (`verbal|signed`), under a `/// Spec §11 (v1.3)` comment.
  - **`TreatmentPlan`** (`treatment_plans`):
    - `branch_id`, `patient_id`, `provider_id` (FK users, `@relation("TreatmentPlanProvider")`), `encounter_id?`.
    - `plan_number` VarChar(20) **@unique**, `title` VarChar(255), `description` Text?, `status` default `draft`, `notes` Text?.
    - `total_estimated` / `total_discount` / `total_final` `Decimal @default(0.00) @db.Decimal(10, 2)`.
    - `presented_at?`, `accepted_at?`, `acknowledgment_method?`, `acknowledgment_note` `@db.Text`? (≤ 500 enforced by the validator — §11 v1.3 types it Text), `completed_at?`, `cancelled_at?`, `cancel_reason` `@db.Text`? (3–500 enforced by the validator).
    - `amends_plan_id?` (self relation `"TreatmentPlanAmendment"`), `created_at`, `updated_at @updatedAt`.
    - Indexes: `@@index([patient_id, status])`, `@@index([branch_id, status, created_at])`, `@@index([amends_plan_id])`, `@@index([provider_id])`.
    - Deliberately **no** `created_by`.
  - **`TreatmentPhase`** (`treatment_phases`): `treatment_plan_id`, `phase_number` Int, `name` VarChar(255), `description` Text?, `status` default `pending`, `sort_order` Int, `created_at`, `updated_at`, `deleted_at?`, `@@index([treatment_plan_id, sort_order])`.
  - **`PlannedProcedure`** (`planned_procedures`):
    - `treatment_phase_id`, `service_id?`, `provider_id?` (`@relation("PlannedProcedureProvider")`).
    - `tooth_number` Int?, `tooth_surfaces String[] @default([])`, `dental_kind DentalProcedureKind?`, `name` VarChar(255).
    - `estimated_price` / `discount` (default 0) / `final_price` `Decimal(10,2)`.
    - `status` default `planned`, `scheduled_date` `@db.Date`?, `completed_date` `@db.Date`?.
    - `procedure_id` uuid? **@unique** (`@relation("PlannedProcedureCompletedBy")`), `notes` Text?, `sort_order` Int.
    - `source_planned_procedure_id?` (self relation `"PlannedProcedureSource"`), `created_at`, `updated_at`, `deleted_at?`.
    - `@@index([treatment_phase_id, sort_order])`.
  - **`Procedure`**: turn `treatment_plan_id` and `planned_procedure_id` into relations (`treatment_plan TreatmentPlan?`, `planned_procedure PlannedProcedure? @relation("ProcedurePlannedRequest")`) with `@@index([treatment_plan_id])`, `@@index([planned_procedure_id])`, and update the 009 "reserved for 011" doc comment.
  - **Back-relations** on `Branch`, `Patient`, `Encounter`, `Service`, `User`.
- [X] T003 Create the migration:
  1. Run `cd server; npm run prisma:migrate -- --name treatment_plans --create-only`.
  2. Edit the generated `server/prisma/migrations/<ts>_treatment_plans/migration.sql` so that `UPDATE "procedures" SET "treatment_plan_id" = NULL, "planned_procedure_id" = NULL;` runs **before** the two new FK constraints (R3). Both FKs are `ON DELETE SET NULL`.
  3. Check the file contains the 4 enum types, 3 tables, unique `plan_number`, unique `planned_procedures.procedure_id` and every index from T002.
  4. Apply with `npm run prisma:migrate` (never `db push`).
- [X] T004 [P] Create `server/src/shared/money.ts` with `roundMoney(n) = Math.round(n*100)/100` and `money(x) = Number(x).toFixed(2)` (R7). Replace the inline rounding and `toFixed(2)` in `server/src/modules/encounter/encounter.service.ts` (`computeTotal`, `serializeProcedure`) with it, and keep `server/tests/encounters/*` green.
- [X] T005 [P] Add `isApprover(userId): Promise<boolean>` (holds the `owner` or `admin` system role) to `server/src/modules/permission/permission.service.ts` (R6). Replace the private `OVERRIDE_ROLES` / `canOverride` in `server/src/modules/appointment/appointment.service.ts` with it, and keep `server/tests/appointments/*` green.
- [X] T006 [P] Add the server keys listed in [contracts/endpoints.md § New server translation keys](./contracts/endpoints.md) to `server/src/config/locales/{en,ar}/translation.json` in lockstep.
  - Reuse existing keys where present: `errors.patient_inactive`, `errors.providers_only`, `errors.surface_not_on_tooth`, `errors.service_not_found`, `validation.invalid_value`.
  - `errors.invalid_plan_transition` takes `{{from}}`/`{{to}}`.
  - `messages.planned_procedures_added` takes `{{count}}`.
- [X] T007 [P] Add the client keys to `client/public/locales/{en,ar}/translation.json` in lockstep:
  - `nav.treatment_plans`
  - `treatment_plans.*` (list page: title, filters, columns, empty state)
  - `treatment_plan.*`:
    - statuses (6), phase statuses (3), item statuses (4), acknowledgment methods
    - header/totals labels
    - actions: new, present, accept, cancel, amend, add phase, add procedure, schedule, complete, cancel item, remove
    - dialogs and their field labels
    - approval/lock hints, "amends"/"amended by", superseded warning, confirmations, toasts
  - `dental.legend.planned`, `dental.work_view.{existing,planned,both}`, `dental.planned.{title,tooltip,columns.*,plan_procedure,draft_hint}`
  - `encounter.procedure.from_plan`, `encounter.procedure.from_plan_none`, `encounter.plans.*`
  - `patient_profile.treatment_plans.*`, `patient_profile.type_treatment_plan`
  - `timeline.treatment_plan` (`{{number}}`, `{{title}}`)
- [X] T008 [P] Create `server/src/modules/treatment-plan/treatment-plan.constants.ts` (R5, R6, R9). It holds:
  - value arrays from `$Enums`
  - `PLAN_NUMBER_PREFIX = 'TP-'`, `PLAN_NUMBER_WIDTH = 5`, `SEQUENCE_NAME = 'treatment_plans'`
  - `PLAN_TRANSITIONS` (manual edges only: `draft→presented`, `presented→accepted`, `{draft,presented,accepted,in_progress}→cancelled`) and `assertPlanTransition(from, to)` → 409 `errors.invalid_plan_transition` (`{{from}}`, `{{to}}`)
  - `ITEM_TRANSITIONS` and `assertItemTransition(from, to, { correction = false })` (research R5):
    - normal edges `planned→scheduled`, `scheduled→planned`, `planned→completed`, `scheduled→completed`, `planned→cancelled`, `scheduled→cancelled`;
    - correction-only edges `completed→planned`, `completed→scheduled`, `completed→cancelled`;
    - `cancelled` terminal;
    - any other pair of **different** statuses (or a correction edge without `correction: true`) → 409 `errors.planned_procedure_not_open`;
    - same-status writes (e.g. rescheduling a `scheduled` item) are not transitions — callers invoke the guard only when the status changes.
  - `OPEN_ITEM_STATUSES = ['planned','scheduled']`, `DRAWN_PLAN_STATUSES = ['presented','accepted','in_progress']`, `LINKABLE_PLAN_STATUSES = ['accepted','in_progress']`
  - pure `derivePhaseStatus(items)` (FR-007)
  - pure `derivePlanStatus(currentStatus, items, { closed = false })`:
    - accepted→in_progress when any item is scheduled or completed;
    - →completed when ≥1 item is completed and all non-cancelled items are completed;
    - completed→in_progress when that condition no longer holds;
    - no automatic change from draft/presented/cancelled, nor when `closed` (FR-015 exception).
  - pure `isClosedPlan(plan)` = status `cancelled`, **or** the plan has any amendment with `accepted_at` set, whatever that amendment's status is now and whatever the original's own status (research R3)
  - pure `editPolicy(status, isApprover, op)` with `op` = `create | update` (item being added or changed), returning the allowed groups `header | itemNotes | itemProvider | schedule | content | prices | removeItem | removePhase` exactly as the table in research R6. On accepted/in_progress plans, approvers get `prices` only with `op = create`.
  - `refusalFor(group, status, isApprover, op)` implementing the R6 refusal mapping:
    - 403 `plan_change_needs_approval`;
    - 409 `plan_prices_locked`;
    - 409 `plan_not_editable` with `{{status}}`.

    `phase_not_empty` is checked by the service after the policy passes.
  - field lists `PLAN_CREATE_FIELDS`, `PLAN_UPDATE_FIELDS`, `PHASE_FIELDS`, `ITEM_FIELDS`, and the field→group map used by the service:

    | Fields | Group |
    |---|---|
    | `title`, `description`, `notes` | header |
    | item `notes` | itemNotes |
    | item `provider_id` | itemProvider |
    | `scheduled_date` | schedule |
    | item `service_id`, `name`, `tooth_number`, `tooth_surfaces`, `dental_kind`, `sort_order`; `status: cancelled`; phase create/update fields; plan `provider_id` | content |
    | `estimated_price`, `discount`, `total_discount` | prices |
    | `DELETE /planned-procedures/:id` | removeItem |
    | `DELETE /treatment-phases/:id` | removePhase |

---

## Phase 2: Foundational (blocks every user story)

- [X] T009 Extend `server/src/shared/clinical-hooks.ts` exactly as [contracts/clinical-hooks.md](./contracts/clinical-hooks.md):
  - `EncounterContext.encounter_date`.
  - `ProcedureContext.planned_procedure_id` / `treatment_plan_id`.
  - `BeforeProcedureSaveContext.planned_procedure_id` / `status`.
  - The `ProcedureDerivations` type. `beforeProcedureSave` returns `Promise<void | ProcedureDerivations>`, and `runBeforeProcedureSave` merges and **returns** the derivations (`{}` when none).
  - `ProcedureSavedContext.previous` / `derived`.
  - The `onEncounterCancelled` hook and a `runEncounterCancelled` runner that catches and logs (`clinical-hook:onEncounterCancelled failed`).
  - No import from any module.
- [X] T010 Wire the v2 seam in `server/src/modules/encounter/encounter.service.ts`:
  - Pass `encounter_date` in every encounter context.
  - Pass `planned_procedure_id` (body value, else the existing one on update) and the resulting `status` to `runBeforeProcedureSave`.
  - Write `treatment_plan_id: derived.treatment_plan_id ?? null`. Remove `treatment_plan_id` from `PROCEDURE_CREATE_FIELDS` / update picks in `encounter.constants.ts`. The validator keeps accepting it (ignored) so old clients do not 400.
  - Pass `previous` (the before-state as a `ProcedureContext`) and `derived` to `runProcedureSaved`.
  - Call `runEncounterCancelled` at the end of `cancelEncounter`.
  - Include `planned_procedure_id` and `treatment_plan_id` in the procedure contexts.
  - Update any 009 test in `server/tests/encounters/*` that asserted a client-supplied `treatment_plan_id` is stored. It is now derived, and null without a planned link.
- [X] T011 [P] In `server/src/modules/dental/dental.service.ts` `reconcileProcedure`, use kind fallback `dental.kind → stored kind → ctx.derived.planned_kind → service dental_kind → 'other'` (FR-018). `dental.hooks.ts` already passes the whole context, so only `reconcileProcedure` reads `ctx.derived`. `server/tests/dental/*` stay green.
- [X] T012 [P] Audit (R11). In `server/src/modules/audit/audit.registry.ts`:
  - Add `treatment-plans` (`treatment_plan`, model `treatmentPlan`, **`sensitiveRead: true`** — patient record with financial data, spec §17 / constitution VII), `treatment-phases` (`treatment_phase`, model `treatmentPhase`, `sensitiveRead: false`) and `planned-procedures` (`planned_procedure`, model `plannedProcedure`, `sensitiveRead: false`), and extend the `model` union.
  - Add an optional `nested?: Record<string, string>` (sub-segment → route) to `AuditedResource`.
  - Set `treatment-plans.nested = { phases: 'treatment-phases', amend: 'treatment-plans' }` and `treatment-phases.nested = { procedures: 'planned-procedures' }`.

  In `audit.constants.ts` `resolveRoute`, consult `resource.nested?.[sub]` **before** the global `findResource(sub)`.

  Add resolver cases to `server/tests/audit/*`:
  - `POST /treatment-plans/:id/phases` → create `treatment_phase`
  - `POST /treatment-phases/:id/procedures` → create `planned_procedure` (**not** `procedure`)
  - `POST /treatment-plans/:id/amend` → create `treatment_plan`
  - `POST /treatment-plans/:id/accept` → update `treatment_plan` with snapshot
  - `POST /encounters/:id/procedures` → still create `procedure`

  Fix the diff normalisation in `server/src/modules/audit/audit.service.ts` (research R11, H4). Make `same(a, b)` value-aware, leaving the stored `before`/`after` values as they are today:
  - a Prisma `Decimal` against a number or numeric string compares numerically (`"350"` equals `"350.00"`);
  - a `Date` against a `YYYY-MM-DD` string compares the date part.

  Add a unit case to `server/tests/audit/*`: an unchanged Decimal/date field yields no change, and a changed one still does. Existing 009 procedure-update audits lose their spurious money changes.
- [X] T013 [P] Create `server/src/shared/planned-work.ts` (R12): `PlannedToothItem` type (`id, plan_id, plan_number, name, dental_kind, surfaces, status, scheduled_date`), `registerPlannedWorkSource(fn)` and `loadPlannedWork(patientId, organizationId)` (returns `[]` when nothing is registered). No module import.
- [X] T014 [P] Timeline permission gate (R13):
  - Add `permission?: string` to `TimelineSource` in `server/src/modules/patient/patient.timeline.ts`.
  - `loadTimeline(patientId, orgId, types, permissions?: Set<string>)` and `timelineTypes(permissions?)` skip sources whose `permission` is not in the set.
  - `patient.service.patientTimeline` and `patient.controller.getTimeline` pass `permissionService.effectivePermissions(req.user.id)` keys.
  - Existing sources declare none, so `server/tests/patients/*` timeline tests stay green unchanged.
- [X] T015 Create `server/src/modules/treatment-plan/treatment-plan.repository.ts`, the only file touching Prisma for plans. It holds:
  - `findPatient(id, org)`, `findEncounter(id, org)`, `findService(id, branch_id)`, `findProvider(id, org)`.
  - `findPlan(id, org)` / `findPhase(id, org)` / `findItem(id, org)`, scoped via `branch.organization_id` and excluding `deleted_at`.
  - `PLAN_DETAIL_INCLUDE`: patient summary, provider, encounter number, amends/amendments summaries (with `status` **and `accepted_at`**, to derive `isClosedPlan` and `amended_by`), phases (non-deleted, by `sort_order`) → items (non-deleted, by `sort_order`) with service/provider/procedure `{ id, encounter_id, encounter { encounter_number } }` and `source { id, status }` (for `superseded_items`, computed on every read — R10).
  - `nextPlanNumber(org)` via `nextSequence(org, 'treatment_plans')`.
  - `withPlanLock(planId, fn)`, which runs `$transaction(async tx => { await tx.$queryRaw\`SELECT id FROM treatment_plans WHERE id = ${planId}::uuid FOR UPDATE\`; return fn(tx) })` (R4).
  - `recompute(tx, planId, { clampDiscount = false })`:
    1. Load the non-deleted items.
    2. Write each phase's `derivePhaseStatus`.
    3. Write `total_estimated = Σ final_price (non-cancelled)`. With `clampDiscount`, set `total_discount = min(total_discount, total_estimated)` (research R8). Then write `total_final` (never negative).
    4. Apply `derivePlanStatus(status, items, { closed: isClosedPlan(plan) })`, stamping or clearing `completed_at`.
    5. Return `{ before, after }` status changes and whether the discount was clamped, for auditing.
  - Explicit draft/presented paths check the bound **before** writing (the service calls `assertDiscountBound(newEstimated, plan.total_discount)` → 409 `errors.plan_discount_exceeds_total`). Accepted/in_progress cancellations and cascades call `recompute` with `clampDiscount: true`.
- [X] T016 [P] Create `server/src/modules/treatment-plan/treatment-plan.validator.ts` with `uuidParam('id')` / `uuidParam('patientId')` and these chains:
  - plan create (`patient_id` uuid, `title` 1–255, `description`/`notes` ≤ 5000, `encounter_id`/`provider_id` optional uuid, `total_discount` optional `isFloat({min:0})`)
  - plan update (same fields optional, at least one)
  - accept (`acknowledgment_method` ∈ `verbal|signed` required, `acknowledgment_note` ≤ 500)
  - cancel (`reason` 3–500 required)
  - phase create/update (`name` 1–255, `description` ≤ 5000, `sort_order` int ≥ 1)
  - item create/update (`service_id` uuid, `name` ≤ 255, `estimated_price`/`discount` `isFloat({min:0})`, `tooth_number` via `isValidToothNumber` with `validation.invalid_value`, `tooth_surfaces` array ⊆ `TOOTH_SURFACES`, `dental_kind` ∈ `DentalProcedureKind`, `provider_id` uuid nullable, `scheduled_date` `YYYY-MM-DD` nullable, `notes` ≤ 5000, `sort_order` int ≥ 1, `status` only `cancelled`)
  - bulk (`service_id` required uuid, `tooth_numbers` an int array of 1–32 **entries**, distinct, each passing `isValidToothNumber` (permanent or deciduous), `discount`, `notes`, `provider_id`)
  - complete (`completed_date` `YYYY-MM-DD` optional, `procedure_id` optional uuid)
  - list query (`status` comma list, `patient_id`, `provider_id`, `from`, `to`, `pagination()`)
  - patient list (`linkable` optional boolean)
- [X] T017 Create the `server/src/modules/treatment-plan/treatment-plan.{controller,routes}.ts` skeleton:
  - Export four routers: `planRoutes`, `phaseRoutes`, `plannedProcedureRoutes`, `patientPlanRoutes` (`mergeParams`).
  - Every route is `authenticate` + `requirePermission('treatment_plans','read'|'write')` + validator + `validateRequest`, and responds via `successResponse`/`createdResponse` only. The controller's `actorOf(req)` returns `{ id, organization_id, branch_id }`.
  - Create `treatment-plan.hooks.ts` (empty `registerClinicalHooks({})` stub) and `treatment-plan.timeline.ts` (stub), both imported from the routes file.
  - Mount in `server/src/app.ts` with literal prefixes: `/api/v1/patients/:patientId/treatment-plans` **before** `/api/v1/patients`, `/api/v1/treatment-plans`, `/api/v1/treatment-phases`, `/api/v1/planned-procedures`.
- [X] T018 [P] Create `client/src/api/treatment-plans.ts`, using `api/client.ts` only.
  - Types: `TreatmentPlanStatus`, `TreatmentPhaseStatus`, `PlannedProcedureStatus`, `AcknowledgmentMethod` (+ const arrays), `PlanSummary`, `PlanDetail`, `TreatmentPhase`, `PlannedProcedure`, `LinkablePlan`, `ListResult`, input types.
  - Helpers: `list`, `get`, `create`, `update`, `present`, `accept`, `cancel`, `amend`, `listForPatient(patientId, { linkable })`, `addPhase`, `updatePhase`, `removePhase`, `addItem`, `addItemsForTeeth`, `updateItem`, `removeItem`, `completeItem`.

  Also declare `PlannedToothItem` (`{ id, plan_id, plan_number, name, dental_kind: DentalProcedureKind | null, surfaces, status, scheduled_date }`) in `client/src/api/dental.ts`, and add `planned?: PlannedToothItem[]` to `Tooth` there. The timeline item `type` is a plain string (`api/patients.ts`), so no type change is needed; `treatment_plan` items are handled where the profile renders them (T048).
- [X] T019 [P] `server/tests/treatment-plans/state-machine.test.ts` (pure, no DB):
  - Every `PLAN_TRANSITIONS` edge is accepted, and every other status pair is rejected by the transition guard.
  - `derivePlanStatus` for all automatic edges, including accepted→completed in one step (through in_progress), the correction completed→in_progress, the all-cancelled plan never completing, draft/presented/cancelled never changing, and `closed: true` never changing.
  - `derivePhaseStatus` for pending/in_progress/completed.
  - Every row of the research R6 `editPolicy` table for writer and approver, including `prices` with `op = create` vs `update` on accepted/in_progress and `removeItem` vs `removePhase` outside draft; every row of the refusal mapping (`refusalFor`).
  - `ITEM_TRANSITIONS`: every normal edge accepted; every correction edge accepted **only** with `correction: true`; every other pair of **different** statuses (including anything from `cancelled`) rejected with `errors.planned_procedure_not_open`. Identity pairs are not enumerated (not transitions).
  - `isClosedPlan` for:
    - a cancelled plan;
    - an original whose amendment was accepted and has since moved on (in_progress, completed or cancelled);
    - an original that completed on its own and whose amendment was then accepted;
    - an ordinary completed plan (**not** closed).
- [X] T020 [P] Create `client/src/components/treatment-plans/status.ts` with badge variant maps for plan/phase/item statuses, plus `planActions(plan, can, isApprover, op)` mirroring the R6 policy (including `op = create | update`, so an approver adding an item to an accepted/in_progress plan may set its prices while editing an existing item may not) to decide which buttons and inputs are enabled. The UI only mirrors the policy; the server enforces it. `isApprover` comes from the login payload's role slugs.

**Checkpoint**: schema migrated, seams extended (hooks v2, planned-work, timeline gate, audit nested map), module mounted with guards, pure state machine tested.

---

## Phase 3: User Story 1 — the doctor builds a treatment plan (P1) 🎯 MVP

**Goal**: create a draft plan (optionally from a visit) and build phases and planned procedures from the service list, with correct totals.
**Independent test**: quickstart step 1; `plans.test.ts` + `items.test.ts` green.

### Tests (write first, expect red)

- [X] T021 [P] [US1] `server/tests/treatment-plans/plans.test.ts`:
  - Create → 201 `draft`, `TP-00001` then `TP-00002`.
  - **Ten concurrent** creates → ten distinct numbers.
  - Provider defaults to a provider caller. A non-provider owner without `provider_id` → 400 field error. `provider_id` of a non-provider → field `errors.providers_only`.
  - `encounter_id` of the same patient is stored; of another patient → 400 `errors.encounter_patient_mismatch`.
  - Inactive or deceased patient → 409 `errors.patient_inactive`. Foreign-org patient → 404. A plan of another organisation opened by id → 404 (a plan of another branch of the same organisation is found — encounter scoping).
  - `GET /treatment-plans/:id` returns the full aggregate (patient summary, phases → items) in one request.
  - Assistant, receptionist and accountant `POST` → 403 (US1-8).
  - Exactly one audit `create treatment_plan` per creation.
  - `GET /treatment-plans/:id` records exactly one `read treatment_plan` audit entry (sensitive read, spec §17). The list and patient-list routes record none.
- [X] T022 [P] [US1] `server/tests/treatment-plans/items.test.ts`:
  - **Phases**: numbered 1, 2, renamed, re-ordered via `sort_order`.
  - **Service item** "Composite filling" 350 / kind `filling`, tooth 14 `['M','O']`, discount 50 → `planned`, name and price copied, `final_price "300.00"`, plan `total_estimated "300.00"`, `total_final` = estimated − plan discount (US1-4).
  - **Standalone item** needs `name` + `estimated_price` (US1-5).
  - **Field errors** (US1-6): discount > price → `errors.discount_exceeds_price`; plan discount > total → `errors.plan_discount_exceeds_total`; tooth 56 → field error; surface `I` on a molar → `errors.surface_not_on_tooth`; non-provider `provider_id`; `dental_kind` dropped when no tooth.
  - **Draft edits** (US1-7): every field editable; `DELETE /planned-procedures/:id` soft-deletes (row kept with `deleted_at`, totals recomputed); `DELETE /treatment-phases/:id` removes the phase and its items.
  - **Discount bound** (FR-005, R8): in a draft plan with a plan discount, removing or cancelling an item, lowering an item's price or raising its discount so the total falls below the plan discount → 409 `errors.plan_discount_exceeds_total`, and nothing changes. `scheduled_date` on a draft item → 409 `errors.plan_not_editable` (`{{status}}` = draft).
  - **Totals** equal the FR-005 formula after every step (SC-003).
  - **Response shape**: item create/update return ItemResult (the item's own `id` + `plan { id, status, totals }`).
  - **Audit**:
    - `POST /treatment-phases/:id/procedures` is recorded as `planned_procedure` create **with the item's id** (not the plan's).
    - `PUT /planned-procedures/:id` records an update whose `changes` contain only the item fields that changed (e.g. `discount`), never plan fields.
    - `DELETE /treatment-phases/:id` records the phase delete plus one `delete planned_procedure` per cascaded item.

### Implementation

- [X] T023 [US1] Implement in `server/src/modules/treatment-plan/treatment-plan.service.ts` + controller + routes:
  - **`POST /treatment-plans`**:
    - Patient active in org.
    - Provider rule (R15).
    - Encounter: same patient, not cancelled.
    - Number via `nextPlanNumber`.
    - `invalidatePatient`.
  - **`GET /treatment-plans/:id`** (serialize PlanDetail with money strings through `shared/money.ts`).
  - **`PUT /treatment-plans/:id`** for draft plans (header, `provider_id`, `total_discount` with the bound).
- [X] T024 [US1] Implement phase and item writes for **draft** plans in `treatment-plan.service.ts`:
  - **Phases**: `POST /treatment-plans/:id/phases` (`phase_number` = max incl. deleted + 1, `sort_order` default = number); `PUT /treatment-phases/:id`; `DELETE /treatment-phases/:id` (soft-delete phase + items).
  - **`POST /treatment-phases/:id/procedures`**:
    - Service defaults (name, `estimated_price`, `dental_kind`) from the same-branch service.
    - Surfaces deduplicated and checked with `surfacesFor`.
    - Kind nulled without a tooth.
    - `final_price = roundMoney(estimated − discount)`.
    - `sort_order` = max + 1.
  - **`PUT /planned-procedures/:id`**, **`DELETE /planned-procedures/:id`** (soft). Every item status write goes through `assertItemTransition`.
  - **Discount bound** for explicit draft paths (price/discount change, remove, cancel): `assertDiscountBound` before writing (R8).
  - **Draft phase removal cascade**: one `auditService.record` (`delete`, `planned_procedure`, description `phase-remove:<phaseId>`) per soft-deleted item (FR-030).

  Every write runs inside `withPlanLock` + `recompute` and calls `invalidatePatient`. Responses:
  - plan routes return PlanDetail;
  - phase routes return the phase;
  - item create/update return **ItemResult** (PlannedProcedureView + `plan { id, status, total_estimated, total_discount, total_final }`), so the audit middleware records the item's id and diffs item fields (R11);
  - deletes return `{ id }`.
- [X] T025 [P] [US1] Create the `client/src/components/treatment-plans/` dialogs:
  - **`PlanFormDialog.tsx`**: title, description, notes, provider `Select` (providers list from the existing users/providers API), optional origin encounter id passed by caller. Create → navigate to `/treatment-plans/:id`; edit mode for header fields.
  - **`PhaseDialog.tsx`**: name, description.
  - **`PlannedProcedureDialog.tsx`**:
    - Service `Select` ("Custom" first) pre-filling name, estimated price and kind.
    - Tooth number `Input`; the 010 `SurfacePicker` and the kind `Select` appear once the tooth is valid.
    - Discount, final price shown live, provider, notes.
    - Server field errors via `useFieldErrors`.
  - Kit components only; inline pickers, no stacked modals.
- [X] T026 [US1] Create `client/src/pages/TreatmentPlan.tsx`:
  - `PageHeader` (plan number, title, status `Badge`), a header `DetailCard` (patient link, provider, origin visit link, dates) and a totals `StatCard` row.
  - One `Card` per phase (by `sort_order`) with an items `Table`: name, tooth/surfaces, kind, estimated, discount, final, status badge, scheduled/completed date, actions.
  - Draft actions: *Add phase*, *Add procedure*, edit, remove (with confirm).
  - `EmptyState` when there are no phases.
- [X] T027 [US1] Wire routes and entry points:
  - `client/src/App.tsx`: `treatment-plans/:id` guarded by `RequirePermission permission="treatment_plans:read"`.
  - `client/src/pages/PatientProfile.tsx`: quick action *New treatment plan* when `can('treatment_plans','write')`, opening `PlanFormDialog` with the patient.
  - `client/src/pages/Encounter.tsx`: *New plan from this visit* in the Actions card when the encounter is open and `can('treatment_plans','write')`, passing `encounter_id`.
- [X] T028 [P] [US1] `client/src/test/pages/TreatmentPlan.test.tsx` (mock `api/treatment-plans`):
  - Draft plan renders phases/items/totals.
  - Adding a phase and a service item pre-fills name/price/kind, and the final price updates live.
  - Server field errors show inline.
  - Removing an item asks for confirmation and reloads.
  - Read-only render for a user without `treatment_plans:write`.
  - Arabic renders (`switchLanguage('ar')`).

  Extend `client/src/test/pages/PatientProfile.test.tsx` (quick action shown only to writers) and `Encounter.test.tsx` (*New plan from this visit* passes `encounter_id`).

**Checkpoint**: US1 is independently demonstrable (MVP): a draft plan can be built, priced and edited.

---

## Phase 4: User Story 2 — the plan is presented, accepted or cancelled (P1)

**Goal**: the state machine and change control (rule 8 approval, rule 12 price lock).
**Independent test**: quickstart step 2; `lifecycle.test.ts` green.

### Tests

- [X] T029 [P] [US2] `server/tests/treatment-plans/lifecycle.test.ts`:
  - **Transitions**:
    - Present: needs ≥1 non-cancelled item (409 `errors.plan_empty`), stamps `presented_at`.
    - Accept: `acknowledgment_method` required (400); stores method/note; stamps `accepted_at`.
    - Every invalid pair → 409 `errors.invalid_plan_transition` (accept a draft, present twice, anything on completed/cancelled).
    - Cancel from each of the 4 source states: stamps `cancelled_at`/`cancel_reason`, cancels open items, keeps completed items; cancel completed/cancelled → 409.
  - **Change control on presented and accepted plans** (US2-5):
    - A doctor adding/cancelling items or adding/renaming phases → 403 `errors.plan_change_needs_approval`.
    - An owner/admin → 200.
    - Items are never deleted outside draft (`DELETE` → 409 `errors.plan_not_editable`, even for an owner).
    - Phases outside draft: a doctor removing an empty phase → 403; an owner removing an empty phase → 200; an owner removing a non-empty phase → 409 `errors.phase_not_empty`.
    - An owner adding a **custom** priced item (with `estimated_price`) to an accepted plan → 201 (`op = create`), and changing its price afterwards → 409 `errors.plan_prices_locked`.
  - **Price lock** (US2-6): an item price/discount change or plan discount change by an **owner** on an accepted plan → 409 `errors.plan_prices_locked`. An owner-added item after acceptance is priced once and then locked.
  - **Discount clamp** (FR-005, R8):
    - On an accepted plan whose discount equals its total, an owner cancelling an item → 200, `total_discount` reduced to the new `total_estimated`, `total_final` ≥ 0, and one automatic audit entry `discount-clamped`.
    - Cancelling a discounted plan clamps the same way and never leaves `total_final` negative.
    - On a presented plan, an owner cancelling an item below the discount → 409 `errors.plan_discount_exceeds_total`.
  - **Refusal mapping** (R6):
    - A doctor changing an item's provider on a presented plan → 403 `errors.plan_change_needs_approval`, while an owner → 200.
    - A doctor changing it on an accepted plan → 200.
    - Anything on a completed/cancelled plan → 409 `errors.plan_not_editable` whose message names the status.
  - **Header/notes edits** by a doctor on presented/accepted → 200 (US2-7).
  - **Automatic cancel cascade** audited per item.
  - **§21 TP edge case 1**: a service price change after acceptance does not alter plan prices.
  - **Inactive patient** (spec edge case): after the patient is set `inactive`, their accepted plan can still be read and cancelled (200), while creating a new plan for them → 409 `errors.patient_inactive`.

### Implementation

- [X] T030 [US2] Implement `POST /treatment-plans/:id/present|accept|cancel` in `treatment-plan.service.ts`:
  - Guard with `assertPlanTransition`; `errors.invalid_plan_transition` carries `{from,to}` params.
  - Cancel cascades open items to `cancelled` (through `assertItemTransition`) inside `withPlanLock`, with `recompute(…, { clampDiscount: true })` and one `auditService.record` per cascaded item (entity `planned_procedure`, description `plan-cancel:<planId>`) plus one for a clamped discount.
  - Each transition calls `invalidatePatient`.
  - Accept leaves a hook point for the US6 closure. Leave a clearly named no-op `closeAmendedOriginal(tx, plan)` called when `amends_plan_id` is set.
- [X] T031 [US2] Enforce `editPolicy` on every write path in `treatment-plan.service.ts` (plan update, phase add/update/remove, item add/update/remove/cancel):
  - Compute the groups touched by the body (field→group map from T008) and check them against `editPolicy(plan.status, await permissionService.isApprover(actor.id), op)`. `op` is `create` for `POST /treatment-phases/:id/procedures` and `update` otherwise. The first disallowed group is refused with `refusalFor(group, status, isApprover, op)`: 403 `errors.plan_change_needs_approval` / 409 `errors.plan_prices_locked` / 409 `errors.plan_not_editable` with `{{status}}` (R6 mapping).
  - Item status **changes** go through `assertItemTransition`; same-status writes (rescheduling) skip it. `PUT { status: 'cancelled' }` on an open item is allowed (approver outside draft; any writer in draft); on a completed/cancelled item → 409 `errors.planned_procedure_not_open`.
  - `DELETE /planned-procedures/:id` = group `removeItem`: draft only.
  - `DELETE /treatment-phases/:id` = group `removePhase`:
    - draft: any writer (items go with it);
    - presented/accepted/in_progress: approver only (writer → 403), and only when the phase holds no non-deleted items (else 409 `errors.phase_not_empty`);
    - completed/cancelled → 409 `errors.plan_not_editable`.
  - Discount bound (R8): draft/presented cancellations and price edits use `assertDiscountBound`; accepted/in_progress cancellations call `recompute(…, { clampDiscount: true })` and audit the clamp.
  - An item cancellation can complete an in-progress plan via `recompute`, audited as automatic.
- [X] T032 [P] [US2] Create `client/src/components/treatment-plans/AcceptPlanDialog.tsx` (acknowledgment method `Select` verbal/signed + note `Textarea`) and `CancelPlanDialog.tsx` (reason `Textarea`, 3–500).
- [X] T033 [US2] Extend `client/src/pages/TreatmentPlan.tsx`:
  - Status actions (*Present*, *Accept…*, *Cancel plan…*) by status and permission via `planActions`.
  - Edit controls per R6 through `planActions`:
    - On accepted/in_progress plans, price fields are read-only when **editing** an existing item or the plan discount, with a "prices locked" hint.
    - They are editable when an approver **adds** a new item (`op = create`).
    - Content actions are shown only for approvers outside draft, with an "Owner/Admin approval" hint for others.
  - *Cancel item* on open items (approver outside draft).
  - Acknowledgment and cancel reason shown in the header.
  - Fully read-only when completed/cancelled.
- [X] T034 [P] [US2] Extend `client/src/test/pages/TreatmentPlan.test.tsx`:
  - The present → accept dialog flow sends the acknowledgment.
  - Cancel requires a reason.
  - A doctor sees no *Add procedure* on an accepted plan and sees the approval hint.
  - An owner sees it. In the *Add procedure* dialog the price inputs are **enabled**, and a custom item with `estimated_price` can be added. In the edit dialog of an existing item the price inputs are **disabled**.
  - Completed plan is read-only.

**Checkpoint**: US1 + US2: plans can be agreed with the patient and protected.

---

## Phase 5: User Story 3 — work done in visits completes the plan (P1)

**Goal**: link encounter procedures to planned items; automatic in-progress/completed; scheduling; manual completion; correction on cancel.
**Independent test**: quickstart steps 4–5; `link.test.ts` green.

### Tests

- [X] T035 [P] [US3] `server/tests/treatment-plans/link.test.ts`. Setup: accepted plan with items A (tooth 14 filling M,O) and B.
  - **Link A** (US3-1, US3-2):
    - `POST /encounters/:id/procedures { planned_procedure_id: A, … }` → procedure `treatment_plan_id` = plan (a client-sent `treatment_plan_id` is ignored).
    - A becomes `completed` with `completed_date` = encounter date and `procedure_id` set.
    - A's phase is `in_progress`, and the plan is `in_progress`.
    - Link B → plan `completed` with `completed_at`.
  - **Refusals** (US3-3):
    - Another patient's item → `details.reason: other_patient`; a plan in draft/presented/cancelled/completed → `plan_state`; a completed (already linked) or cancelled item → `not_open`. All return 409 `errors.planned_procedure_not_linkable`. An item that fails several checks reports the first in that order. An item id of another organisation → 404 `errors.planned_procedure_not_found`. Nothing is stored (procedure count unchanged).
    - A caller without `treatment_plans:write` (custom role with `encounters:*` only) → 403 `errors.plan_link_forbidden` (US3-9).
  - **Scheduling** (US3-4):
    - Set the date on an open item → `scheduled`, plan accepted→`in_progress`, and an automatic audit entry for the plan change.
    - **Reschedule** a `scheduled` item to another date → 200, still `scheduled`.
    - Clear the date → `planned`; the plan stays in_progress.
    - Scheduling on a draft/presented plan → 409 `errors.plan_not_editable`.
    - Scheduling a completed item → 409 `errors.planned_procedure_not_open`.
  - **Link permission** (FR-014):
    - A user **without** `treatment_plans:write` (custom role with `encounters:*`) saves a standalone procedure → 201.
    - The same user edits the notes of an already-linked procedure (link unchanged) → 200, and the item stays completed.
    - The same user clears the link (`planned_procedure_id: null`) → 403 `errors.plan_link_forbidden`.
  - **Manual complete** (US3-5):
    - `POST /planned-procedures/:id/complete` with `completed_date` in the future → 400.
    - With `procedure_id` of another patient, a cancelled procedure, an already-linked procedure, or a `completed` procedure of a **cancelled encounter** → 400 `errors.procedure_not_linkable`.
    - Valid → both link sides written, and automatic audit entries for the item, phase and plan status changes.
  - **Correction** (US3-6): cancel the procedure (status-only `PUT /procedures/:id`), change its `planned_procedure_id`, or cancel its open encounter → the item returns to `scheduled`/`planned`, link and date cleared; a completed plan → `in_progress`, `completed_at` null; audited.
  - **Correction in a closed plan** (FR-015 exception):
    - After an item is completed by procedure P, cancel the plan (the completed item stays completed), then cancel P → the item becomes `cancelled`, link cleared, and the plan stays `cancelled`.
    - The same happens for a `completed` original whose amendment was accepted, **even after the amendment itself has moved on to in_progress**: the original stays `completed`.
  - **Re-completion** (unchanged link, branch 3):
    - A doctor **without** `treatment_plans:write` cancels their linked procedure (the item reopens), then sends a status-only `PUT { status: 'completed' }` → 200, and the item completes again.
    - If the plan was cancelled in between → 200, and the link is inert: the item is not completed and the plan is unchanged.
  - **New link on a cancelled procedure** (branch 4): naming another patient's item → 409 `other_patient`, and nothing completes.
  - **Cancelled encounter** (M3): cancel encounter E (the item reverts), then send a status-only `PUT /procedures/:id { status: 'completed' }` for E's procedure → 200 (009 allows it), but the item stays open and the plan unchanged.
  - **Standalone** procedure changes nothing (US3-7, §21 TP edge case 3).
  - **Kind order** (US3-8): kind chosen > planned `dental_kind` > service kind > `other` on the created tooth procedure.
  - **Encounter reopen** changes nothing.
  - **Concurrency**: two procedures completing the last two items of one plan concurrently → plan `completed` exactly once (SC-002).
  - **Partial completion** then cancel (§21 TP edge case 4): the plan stays `in_progress` and can be cancelled; completed items stay completed.

### Implementation

- [X] T036 [US3] Implement in `treatment-plan.service.ts` + repository (created before the hooks that call it, T037):
  - **`validatePlannedLink(ctx)`**, used by the before-hook. Implement the **four branches of [contracts/clinical-hooks.md](./contracts/clinical-hooks.md#treatment-plan-handlers-treatment-planhooksts) in that exact order** (first match wins):
    1. Cancelled encounter → `{ treatment_plan_id: existing }`, no checks.
    2. `requested` null → `{ treatment_plan_id: null }`. Clearing a previous link needs `treatment_plans:write` (403 `errors.plan_link_forbidden`). A procedure that never had a link needs **no permission**, so standalone saves by any encounter writer keep working (FR-031).
    3. `requested === previousLink` (unchanged link: notes edit, cancel, or re-completion) → **no permission check, no refusal**; returns the item's plan id and kind when the item exists.
    4. New or different link (any procedure status):
       - permission (`treatment_plans:write`) → 403;
       - existence → 404;
       - reasons in order `other_patient` → `plan_state` → `not_open` → 409 with `details.reason`;
       - returns `{ treatment_plan_id, planned_kind }`.
  - **`reconcileProcedureLink`** (R3/R4, idempotent):
    - Revert the item whose `procedure_id` = the procedure when it is cancelled or points elsewhere. Use `assertItemTransition(…, { correction: true })`:
      - reopen to `scheduled`/`planned`;
      - or, when `isClosedPlan(plan)`, set `cancelled`, leave the plan status alone, and clamp the discount (FR-015 exception).
    - Complete the named item only when the procedure is `completed`, the encounter is not cancelled, the item is open **and its plan is accepted/in_progress**. Otherwise the link is inert: nothing completes and nothing is refused (an unchanged link that is no longer linkable).
    - Each affected plan runs in its own `withPlanLock` + `recompute`.
    - Every item/phase/plan status change is recorded with `auditService.record` (description `procedure:<id>` / `correction:procedure:<id>`).
    - Calls `invalidatePatient` when anything changed (FR-023).
  - **`revertForEncounter`**: finds items whose `procedure_id` belongs to the encounter's procedures, then reverts and invalidates as above.
  - **Scheduling in `PUT /planned-procedures/:id`**:
    - `scheduled_date` is allowed only on accepted/in_progress plans and open items.
    - Set → `scheduled`; cleared → `planned`; a new date on a `scheduled` item is a reschedule with no status change and no guard call.
    - `recompute` moves the plan. The `{ before, after }` it returns is recorded with `auditService.record` (description `schedule:<itemId>`), since the middleware only records the item (FR-030).
  - **`POST /planned-procedures/:id/complete`**:
    - Validation per contract. `procedure_id`, when given, must be same-patient, `completed`, unlinked, and from an encounter **that is not cancelled** (else 400 `errors.procedure_not_linkable`).
    - Writes `planned_procedures.procedure_id` and `procedures.planned_procedure_id`/`treatment_plan_id` in one transaction.
    - Audit records: the procedure-side write, plus the phase/plan changes from `recompute` (description `manual-complete:<itemId>`).
    - Returns **ItemResult**. Scheduling through `PUT` also returns ItemResult.
- [X] T037 [US3] Fill in `server/src/modules/treatment-plan/treatment-plan.hooks.ts` (the T017 stub; if US5's T051 already added the planned-work registration there, keep it alongside) per [contracts/clinical-hooks.md](./contracts/clinical-hooks.md#treatment-plan-handlers-treatment-planhooksts):
  - **`beforeProcedureSave`** → `treatmentPlanService.validatePlannedLink(ctx)`.
  - **`onProcedureSaved`** → `treatmentPlanService.reconcileProcedureLink(ctx)`.
  - **`onEncounterCancelled`** → `treatmentPlanService.revertForEncounter(ctx)`.
- [X] T038 [US3] Implement `GET /patients/:patientId/treatment-plans` (both the summary list, ordered in_progress, accepted, presented, draft, completed, cancelled, and `?linkable=true` with `open_items`) in the service/controller/`patientPlanRoutes`. Summaries carry `progress { completed, total }`.
- [X] T039 [US3] Create `client/src/components/treatment-plans/CompleteItemDialog.tsx`: completion date `Input type="date"`, default today, `max` today. The UI completes by date only; linking an existing procedure stays API-only (contract), and visit procedures link through the procedure form (T040).

  Wire the item actions into `client/src/pages/TreatmentPlan.tsx` (sequential with T026/T033, same file). On open items of accepted/in_progress plans:
  - *Complete…* opens `CompleteItemDialog`;
  - *Schedule* is an inline `Input type="date"` with *Clear*, shown per `planActions`.

  Each calls `updateItem`/`completeItem` and then reloads the plan.
- [X] T040 [US3] Extend `client/src/components/encounters/ProcedureDialog.tsx` with an inline *From treatment plan* `Select`, shown only when `can('treatment_plans','write')`.
  - Options come from `listForPatient(patientId, { linkable: true })`, labelled `TP-00001 · Composite filling · #14 (M, O)` and grouped by plan in option order. A "None" option comes first.
  - When editing a procedure that is already linked, its (completed) item is not in the linkable list, so add it as an **extra option**. Label it with the plan number from the patient's plans (`listForPatient(patientId)`, already loaded for T041's card; map `treatment_plan_id` → `plan_number`) plus the procedure's own name and tooth, e.g. `TP-00001 · Composite filling · #14`. Never fetch `GET /treatment-plans/:id` for it (that is an audited sensitive read). Pre-select it.
  - Picking an item pre-fills `service_id`, name, `unit_price` = estimated price, discount, quantity 1, tooth, surfaces and kind. The fields stay editable.
  - Send `planned_procedure_id` **only when the picker is shown and its value changed**. Without the picker (no `treatment_plans:write`) or with an unchanged value, omit the field, so the server keeps the stored link and no plan permission is needed. Choosing "None" on a linked procedure sends `null` (clearing — server requires plan write).
  - Show server 409/403 in the banner.
- [X] T041 [US3] Create `client/src/components/treatment-plans/EncounterPlansCard.tsx`: the patient's active plans with progress and links, from `listForPatient(patientId)`. Render it in the right column of `client/src/pages/Encounter.tsx` after Procedures, **only when `can('treatment_plans','read')`** (SC-006).

  Linked procedure rows get a small plan-number badge. The number comes from the card's `listForPatient` data (map `treatment_plan_id` → `plan_number`), and the badge is shown only with read access; without it the procedures table is unchanged.
- [X] T042 [P] [US3] Extend `client/src/test/pages/Encounter.test.tsx`:
  - The picker is listed for writers only.
  - Picking an item pre-fills the fields and submits `planned_procedure_id`.
  - Editing a linked procedure pre-selects its current item (extra option) and, when only the notes change, submits **no** `planned_procedure_id`.
  - Choosing "None" submits `null`.
  - A 409 shows in the banner.
  - The plans card and procedure badges render with `treatment_plans:read` and are absent without it.

  Extend `client/src/test/pages/TreatmentPlan.test.tsx`: schedule/clear date and manual completion dialog.

**Checkpoint**: P1 complete. Plans are built, agreed and completed from visits with automatic status.

---

## Phase 6: User Story 4 — plans are easy to find and visible to the right people (P2)

**Goal**: branch list page, patient profile section, timeline items, receptionist full read, sidebar.
**Independent test**: quickstart step 8; `plans.test.ts` list cases + `timeline.test.ts` green.

### Tests

- [X] T043 [P] [US4] Extend `server/tests/treatment-plans/plans.test.ts`:
  - `GET /treatment-plans` returns only the caller's branch, newest first, with filters `status` (comma list), `patient_id`, `provider_id`, `from`/`to`, and `skip`/`take` with `total`.
  - `GET /patients/:id/treatment-plans` ordering, progress counts, and the `linkable` variant.
  - A **receptionist** (summary scope) gets the same payload as an owner, prices included (US4-5, rule 16).
  - A user without the grant → 403 (US4-6).
- [X] T044 [P] [US4] `server/tests/treatment-plans/timeline.test.ts`:
  - A plan yields a `treatment_plan` timeline item (`timeline.treatment_plan`, `{number,title}`, status, `ref`); `?types=treatment_plan` filters.
  - A custom role with `patients:read` but no `treatment_plans:read` sees neither the items nor the type in `types`.
  - Existing appointment/encounter items are unchanged.
  - A plan write invalidates the patient profile cache.

### Implementation

- [X] T045 [US4] Implement `GET /treatment-plans` (branch-scoped list, filters, pagination via `pagination()`) in the service/controller/`planRoutes`.
- [X] T046 [US4] Implement `server/src/modules/treatment-plan/treatment-plan.timeline.ts`: `registerTimelineSource({ type: 'treatment_plan', permission: 'treatment_plans:read', load })`, one item per plan (date `created_at`), replacing the stub.
- [X] T047 [P] [US4] Create `client/src/pages/TreatmentPlans.tsx` (list):
  - `FilterBar` with status `Select`, date `Input`s and the patient filter from the query string, plus a provider `Select` from `GET /providers` shown **only when `can('appointments','read')`**. That endpoint requires it, so accountants and similar roles don't see the provider filter (research R16).
  - `TableCard` + `Table` + `Pagination` (`TAKE = 20`), rows linking to the plan.
  - Status badges from `status.ts`.

  Add the sidebar entry in `client/src/layout/navigation.ts` (`{ to: '/treatment-plans', labelKey: 'nav.treatment_plans', icon: ClipboardList, permissions: ['treatment_plans:read'] }`) and the route in `client/src/App.tsx` (`RequirePermission permission="treatment_plans:read"`).
- [X] T048 [P] [US4] Create `client/src/components/treatment-plans/PatientPlansSection.tsx`:
  - A `DetailCard` listing active plans first and completed/cancelled ones collapsed, each with number, title, status badge, progress `completed/total` and final total.
  - *New plan* for writers (reuses `PlanFormDialog`).

  Mount it in `client/src/pages/PatientProfile.tsx` when `can('treatment_plans','read')`. Keep the T027 quick action: both it and the section's *New plan* open the same `PlanFormDialog` instance (one dialog state in the page, so modals never stack). Timeline items of type `treatment_plan` get a ghost *Open* button navigating to `/treatment-plans/:id` (like encounters).
- [X] T049 [P] [US4] Client tests:
  - `client/src/test/pages/TreatmentPlans.test.tsx`: filters call `list` with params, pagination, row navigation, hidden without permission; an **accountant** (`treatment_plans:read` without `appointments:read`) sees the list with no provider filter and no `GET /providers` call.
  - Extend `PatientProfile.test.tsx`: section ordering, collapsed closed plans, timeline plan item opens the plan.
  - Extend `client/src/test/layout/*`: sidebar entry visible only with `treatment_plans:read`.

**Checkpoint**: plans are reachable from the sidebar, the profile and the timeline.

---

## Phase 7: User Story 5 — planned work appears on the odontogram (P2)

**Goal**: planned layer by kind, Existing/Planned/Both selector remembered per device, legend, tooltip and panel; permission-gated data.
**Independent test**: quickstart step 3 + step 4 (chart after completion); `chart.test.ts` + odontogram tests green.

### Tests

- [X] T050 [P] [US5] `server/tests/treatment-plans/chart.test.ts`:
  - `GET /dental-charts/:id/teeth` for a doctor includes `planned` on teeth 3 (crown) and 14 (filling M,O) from a presented/accepted/in_progress plan.
  - Items of draft/cancelled plans, completed/cancelled items and tooth-less items are absent.
  - After completing the filling through a visit procedure on tooth 14, the tooth has existing work and no planned item (US5-7). After completing another item **by hand**, its planned item is gone and no existing work is added (SC-005 wording).
  - A caller with `dental_chart:read` but without `treatment_plans:read` (custom role) gets no `planned` key on any tooth (US5-8, rule 11).
  - The 010 teeth payload is otherwise unchanged.

### Implementation

- [X] T051 [US5] In `server/src/modules/treatment-plan/treatment-plan.{repository,service}.ts`, implement `loadPlannedWork(patientId, org)`: open items with a tooth, of the patient's presented/accepted/in_progress plans, mapped to `PlannedToothItem`. Register it with `registerPlannedWorkSource` from `treatment-plan.hooks.ts`, **adding to** whatever that file already registers (the T037 clinical hooks, if US3 ran first) — never replacing it.
- [X] T052 [US5] In `server/src/modules/dental/dental.service.ts` `listTeethForChart` (it already receives the actor from the controller), when `permissionService.effectivePermissions(actor.id)` contains `treatment_plans:read`, call `loadPlannedWork(chart.patient_id, org)` and attach `planned` (grouped by `tooth_number`, stable order) to each serialized tooth; otherwise omit the key (R12).
- [ ] T053 [US5] Extend `client/src/components/dental/Odontogram.tsx` per [contracts/odontogram-planned.md](./contracts/odontogram-planned.md):
  - First add the pure helper `plannedWorkOf({ status, planned })` to `client/src/components/dental/work.ts` exactly as the contract's *Drawing* section:
    - On a missing tooth it returns only ring (implant or pontic) and pontic/bridge (pontic).
    - `extraction` is a flag of its own and never sets `marker` by itself.
    - `marker` is set **whenever any** planned item's kind is scaling, other or none, even next to shaped items.
    - `workOf` stays unchanged.
  - New props: `view` (default `'existing'`) and `showPlanned` (default `false`). The planned layer uses `plannedWorkOf`.
  - Planned shapes: dashed `stroke-primary` `strokeDasharray="4 3"`, `fill-primary-light` fills, `data-planned` attributes, the planned cross for extraction, a marker for undrawn kinds, and dashed planned bridge connectors (`data-planned-connector`) from `bridgeConnectors` over planned units.
  - `view` filtering of the existing and planned layers.
  - Legend item `data-legend="planned"` rendered **only when `showPlanned`**. The `<title>` tooltip appends the planned kinds as text; the linked list lives in the panel (T055).
  - Impacted/unerupted styling unchanged. Token utilities only.
- [ ] T054 [US5] Extend `client/src/components/dental/DentalChartSection.tsx`:
  - An *Existing / Planned / Both* button group in the card actions (`Button size="sm"`, primary/secondary, `aria-pressed`), shown only when `can('treatment_plans','read')`.
  - State persisted under `localStorage` key `dental.workView` with try/catch helpers like `dental.labelMode`; default `both`, invalid → `both`; passed to `Odontogram` together with `showPlanned = can('treatment_plans','read')`.
  - New `allowPlan` prop (default `false`), forwarded to `SelectionCard` for T063. **Also edit `client/src/pages/PatientProfile.tsx`** to pass `allowPlan` (after T048, which edits the same file). `Encounter.tsx`'s chart modal never passes it.
- [ ] T055 [P] [US5] Extend `client/src/components/dental/ToothPanel.tsx` with a *Planned work* `DetailCard` (only when the tooth has planned items). Its `Table` shows plan number (link to `/treatment-plans/:plan_id`), name, kind, surfaces, status badge and scheduled date.
- [ ] T056 [P] [US5] Client tests:
  - Extend `client/src/test/components/dental/Odontogram.test.tsx`:
    - planned crown on 3 → `data-planned="ring"` with the dashed primary class;
    - filling M,O on 14 → planned fills on those zones;
    - planned extraction cross, marker for scaling, planned connector between neighbouring planned bridge units;
    - `view="existing"` hides the planned layer and `view="planned"` hides existing work;
    - impacted tooth keeps its `stroke-text-faint` dashed outline distinct from planned;
    - on a `missing` tooth only a planned implant (ring) or pontic is drawn — a planned filling or crown there draws nothing (listed in the panel only);
    - a planned extraction draws the cross and **no** marker;
    - legend contains `planned` with `showPlanned` and **does not** without it;
    - SVG stays `dir="ltr"` in Arabic.
  - Extend `client/src/test/components/dental/work.test.ts` with `plannedWorkOf` cases:
    - implant on a missing tooth → ring;
    - pontic on a missing tooth → pontic + ring;
    - filling on a missing tooth → nothing;
    - extraction → `extraction` without `marker`;
    - scaling or null kind → `marker`;
    - crown + scaling → ring **and** marker;
    - the fill/ring rules on a present tooth match `workOf`.
  - Extend `DentalChartSection.test.tsx`: the selector is hidden without `treatment_plans:read`; choosing *Planned* persists to `dental.workView` and is restored on remount; a corrupt stored value falls back to *Both*.
  - Create `client/src/test/components/dental/ToothPanel.test.tsx` (new file; mock `api/dental`): the *Planned work* card lists items with plan links when `planned` is present and is absent otherwise.

**Checkpoint**: the chart shows the plan on the teeth.

---

## Phase 8: User Story 6 — an accepted plan is amended (P2)

**Goal**: amended version linked to the original; accepting it closes the original (§21 TP edge case 2).
**Independent test**: quickstart step 6; `amend.test.ts` green.

### Tests

- [ ] T057 [P] [US6] `server/tests/treatment-plans/amend.test.ts`:
  - **Amend** a presented, an accepted and an in-progress plan → 201 draft with a new number and `amends_plan_id`.
    - It copies title, phases and open items (prices, discount, tooth, surfaces, kind, provider, notes, `source_planned_procedure_id`). It does **not** copy `scheduled_date`: copies are `planned`.
    - It does not copy completed or cancelled items.
    - The original is unchanged (US6-1).
  - **Refusals**: amending a draft/completed/cancelled plan → 409; a second pending amendment → 409 `errors.plan_amendment_pending` with `details.amendment_id` (US6-4).
  - **Draft amendment** accepts new prices (US6-2).
  - **Accept the amendment** (US6-3):
    - Original with ≥1 completed item → `completed`, open items cancelled.
    - Original with none → `cancelled` with `cancelled_at`.
    - Both details show the links (`amends` / `amended_by`).
  - **Cancel a pending amendment** → original untouched and amendable again (US6-5).
  - **Original stays usable while an amendment is pending**: scheduling and visit links work (US6-6).
  - **Original item completed meanwhile** → acceptance returns `warnings: ['amendment_items_completed_on_original']`, and **every** later `GET` of the amendment still lists them in `superseded_items` (US6-7). A doctor cannot cancel those copies on the accepted amendment (403); an owner can.
  - **Original cancelled (or completed) while the amendment is pending** → accepting the amendment succeeds and leaves the original's status and items untouched (US6-8). No cancelled→completed change is ever written.
  - **Discount clamp on closure**: a discounted original whose open items are cancelled by the closure never ends with a negative `total_final`.
  - **Audit**: `create treatment_plan` for the amend, and automatic entries for the closure.

### Implementation

- [ ] T058 [US6] Implement `POST /treatment-plans/:id/amend` in `treatment-plan.service.ts` + repository:
  - Checks: source status, pending amendment, patient active.
  - One transaction copies the plan, its phases and open items, **without `scheduled_date`** (copies are `planned`), setting `source_planned_procedure_id`.
  - Registry `nested.amend` already audits the create.
  - Calls `invalidatePatient` after the amend and after the T059 closure (FR-023).
- [ ] T059 [US6] Replace the T030 no-op `closeAmendedOriginal(tx, plan)`:
  - Lock the original. If it is **not** presented/accepted/in_progress (already completed or cancelled), do nothing.
  - Otherwise cancel its open items (`assertItemTransition`), run `recompute(…, { clampDiscount: true })`, then set `completed` (≥1 completed item, `completed_at`) or `cancelled` (`cancelled_at`, `cancel_reason` null).
  - Audit each automatic change, including a clamped discount.
  - Serialise `superseded_items` in **every** PlanDetail of an amendment: open copies whose `source` item is completed, using the T015 include. The accept response adds the warning when that list is non-empty.
  - Include `amended_by` in the original's detail: the amendment with `accepted_at` set, if any (kept even if that amendment is later cancelled — the original stays closed because of it); otherwise the newest pending amendment.
- [ ] T060 [P] [US6] Client:
  - *Amend* action on presented/accepted/in-progress plans in `client/src/pages/TreatmentPlan.tsx` (confirm, then navigate to the new plan).
  - "Amends TP-…" / "Replaced by TP-…" links in the header.
  - Whenever an amendment's PlanDetail has a non-empty `superseded_items` (on every load, not only right after accepting), show a warning `Alert` naming those items. The *Cancel item* shortcuts appear **only for approvers** (`isApprover`, since cancelling items on an accepted plan needs Owner/Admin); others see the names only.
  - Extend `client/src/test/pages/TreatmentPlan.test.tsx` accordingly.

**Checkpoint**: accepted plans can change without breaking price locks.

---

## Phase 9: User Story 7 — plan a procedure for the selected teeth (P2, optional)

**Goal**: one planned item per selected tooth from the odontogram multi-select, all-or-nothing.
**Independent test**: quickstart step 7; `bulk.test.ts` green.

### Tests

- [ ] T061 [P] [US7] `server/tests/treatment-plans/bulk.test.ts`:
  - `POST /treatment-phases/:id/procedures/bulk { service_id: <Fissure sealant>, tooth_numbers: [2,3,14,15] }` → four whole-tooth items with the service name, price and kind `sealant`; totals recomputed; four audit entries (4-segment path).
  - Any invalid tooth, a duplicate, or an empty list → 400 and nothing added (all-or-nothing).
  - A non-draft plan → 409 `errors.plan_not_editable`.
  - A non-writer → 403.

### Implementation

- [ ] T062 [US7] Implement the bulk endpoint in `treatment-plan.service.ts`/controller/`phaseRoutes`: one `withPlanLock` transaction, per-item `auditService.record`, returns PlanDetail with `messages.planned_procedures_added` (`{{count}}`).
- [ ] T063 [US7] Create `client/src/components/treatment-plans/PlanTeethDialog.tsx`:
  - Fields: target plan (patient's draft plans + *New plan…* with title), phase (+ *New phase…* with name), service (required), discount, notes.
  - Submit chains create plan → add phase → `addItemsForTeeth`. The dialog **stores the ids of any plan/phase it created**, so a retry after a failed bulk call reuses them and never creates a second plan or phase.
  - Hint: planned marks appear once the plan is presented.

  Add *Plan procedure* to `client/src/components/dental/SelectionCard.tsx`, shown only when `DentalChartSection`'s `allowPlan` (T054) is true **and** `can('treatment_plans','write')`. Reload the chart after success.
- [ ] T064 [P] [US7] Client tests:
  - `client/src/test/components/treatment-plans/PlanTeethDialog.test.tsx`:
    - new plan + new phase chain;
    - existing draft plan;
    - a failed bulk call keeps the dialog open, and a retry calls `create`/`addPhase` **once** in total.
  - Create `client/src/test/components/dental/SelectionCard.test.tsx` (new file): the *Plan procedure* action is hidden without `allowPlan` (encounter modal) or without write, and shown on the profile for writers.

**Checkpoint**: all seven stories are delivered.

---

## Phase 10: Polish & cross-cutting concerns

- [ ] T065 Extend `server/tests/rbac/matrix.test.ts` with the **17** routes from [contracts/endpoints.md § RBAC replay additions](./contracts/endpoints.md):
  - Read routes allowed for owner/admin/doctor/assistant/accountant and the receptionist (`summary`).
  - Write routes allowed for owner/admin/doctor; assistant/receptionist/accountant get 403.
  - Fixtures: one draft plan with a phase and an item, plus a fresh plan per state-changing route. Destructive routes run last.
- [ ] T066 [P] Update `server/tests/dental/registry.test.ts` (and any `ENTITY_TYPES` expectation) for `treatment_plan`, `treatment_phase` and `planned_procedure`. Optionally add the new routes to the `CONTRACT` list of `server/tests/architecture/auth-matrix.test.ts`.
- [ ] T067 [P] Add a performance case to `server/tests/treatment-plans/plans.test.ts`: a plan with 5 phases × 10 items; `GET /treatment-plans/:id` answers within 2000 ms using one aggregate query (SC-007).
- [ ] T068 [P] Add a server locale parity check for the new keys (`server/tests/locales/parity.test.ts` passes). Add client `test/locales.test.ts` coverage for new `t()` keys, with en/ar parity and no empty strings (SC-008).
- [ ] T069 Run everything and fix until green:
  - Server: `npm test`, `npm run lint`, `npm run build`.
  - Client: `npm test`, `npm run lint`, `npm run build` (tokens/design-system/gallery guards included).
- [ ] T070 Validate [quickstart.md](./quickstart.md) manual scenarios 1–9 against a dev database (`prisma:deploy` + `seed`). Record anything the owner must test manually.
- [ ] T071 Docs (constitution II, CLAUDE.md feature checklist):
  - Tick `phases.md` lines 63–66 honestly (⚠ note if anything is partial).
  - Add the 011 row, verification results, manual checks and feature-log entry to `docs/status-report.md`. Record SC-001 (3-minute build and present) as a manual owner check. Under §5 *Known limitations*, record that patient, encounter and plan numbers use per-organisation counters over globally unique columns and would collide once a second organisation exists (research R9).
  - Mark 011 implemented in `specs/README.md`.
  - Update the `CLAUDE.md` project-structure block (new `treatment-plan` module, `shared/{planned-work,money}.ts`, clinical-hooks v2, `components/treatment-plans/`, pages, api file, migration list).
  - Set `spec.md` status to implemented.
- [ ] T072 Commit in Conventional Commits groups:
  - `docs(011)` for the spec, plan and v1.3 amendment, if not yet committed.
  - `feat(server)` for the schema/migration and module.
  - `feat(server)` for the hooks v2 and dental/timeline integration.
  - `feat(client)` for the plans UI.
  - `feat(client)` for the odontogram planned layer.
  - `test` and `docs` groups as needed.

  Then `git merge --no-ff 011-treatment-plans` into `master` and push both `master` and `011-treatment-plans` (CLAUDE.md: no pull requests).

---

## Dependencies & execution order

### Phase dependencies

- **Setup (T001–T008)**: T003 depends on T002; T004–T008 are independent of each other.
- **Foundational (T009–T020)**:
  - T010 depends on T009.
  - T011 depends on T009 (uses `derived`).
  - T015 depends on T003 and T008.
  - T017 depends on T015 and T016.
  - T012, T013, T014, T016, T018, T019, T020 can run in parallel.
  - Blocks every story.
- **US1 (T021–T028)**: after Foundational. The MVP.
- **US2 (T029–T034)**: after US1 (same service/page files; state machine on top of draft editing).
- **US3 (T035–T042)**: after US2 (needs accepted plans and `editPolicy` scheduling rules). Within it: T036 (service) → T037 (hooks calling it) → T038; T039 edits `TreatmentPlan.tsx` after T026/T033, so it is not `[P]`.
- **US4 (T043–T049)**: after US1; can run alongside US2/US3 except T048, which touches `PatientProfile.tsx` after T027.
- **US5 (T050–T056)**: after Foundational + US1 (plans exist) and US2 (presented/accepted states to draw). Independent of US3/US4 except the "completed gives way" case (T050), which needs US3, and T054's `PatientProfile.tsx` edit, which runs after US4's T048 (same file).
- **US6 (T057–T060)**: after US2 (accept) and US3 (completed items on the original).
- **US7 (T061–T064)**: after US1 + US5 (selection card / chart section changes).
- **Polish (T065–T072)**: after all delivered stories.

### Within each story

Tests are written first and fail. Then repository/service, then controller/routes, then client, then client tests. Tasks editing `treatment-plan.service.ts` or `TreatmentPlan.tsx` run sequentially.

## Parallel opportunities

- **Setup**: T004, T005, T006, T007, T008 together (different files).
- **Foundational**: T012, T013, T014, T016, T018, T019, T020 together once T009 is done.
- **US1**: T021 ∥ T022 (tests), T025 ∥ T023/T024 (client dialogs vs server service), T028 after T026/T027.
- **US4**: T047 ∥ T048 ∥ T045/T046.
- **US5**: T050 ∥ T053 ∥ T055 (server test, odontogram, tooth panel); T051 → T052. T051 and T037 both add registrations to `treatment-plan.hooks.ts`; whichever runs second appends and never replaces.

```text
# Example: Foundational fan-out after T009
Task: "T012 audit registry nested map + resolver tests"
Task: "T013 shared/planned-work.ts registry"
Task: "T014 timeline permission gate"
Task: "T016 treatment-plan.validator.ts"
Task: "T018 client api/treatment-plans.ts + dental/patients types"
Task: "T019 state-machine.test.ts"
```

## Implementation strategy

1. **MVP**: Setup + Foundational + US1. Draft plans are built and priced (demo: quickstart step 1).
2. **+US2**: plans are presented, accepted and cancelled, with approval and price lock.
3. **+US3**: visits complete plans automatically. This is where the P1 value is delivered, and it closes the 009/010 hand-offs.
4. **+US4, US5**: visibility (list, profile, timeline) and the odontogram overlay.
5. **+US6, US7**: amendments, then the optional selected-teeth shortcut. US7 may be dropped without affecting the others (FR-027 is optional).
6. **Polish**: RBAC replay, performance, docs, merge.
