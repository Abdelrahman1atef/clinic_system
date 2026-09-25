# Implementation Plan: Treatment Plans

**Branch**: `011-treatment-plans` | **Date**: 2026-09-24 | **Spec**: [spec.md](./spec.md)

## Summary

This adds a new server module, `treatment-plan`. It covers plans, phases and planned procedures, with
all §11 endpoints plus the v1.3 `amend` and `procedures/bulk` endpoints, and the patient plan list from §7.
Plan state machines are data plus pure derivation functions. Change control follows rule 8 and rule 12:
Owner/Admin approval and price locks. Totals are stored and recomputed under a per-plan row lock.

The plan module reaches the clinical engine through an extended plugin seam (`shared/clinical-hooks.ts` v2):

- The before-hook validates a procedure's `planned_procedure_id` and derives `treatment_plan_id` and the
  planned kind.
- The after-hooks complete or revert the planned item and advance or correct the plan.
- A new `onEncounterCancelled` hook reopens items that the cancelled encounter's procedures had completed.

The dental chart reads open planned items through a small shared registry, and only for callers who hold
`treatment_plans:read`. The patient timeline gains a permission-gated `treatment_plan` source.

On the client:
- A plans list page and a plan detail page with dialogs.
- A plans section on the patient profile and a plans card on the encounter page.
- An inline *From treatment plan* picker in the procedure dialog.
- A planned layer on the odontogram, with an Existing/Planned/Both selector, a legend entry and a panel card.
- *Plan procedure* for selected teeth (optional, P2).

The MVP spec was amended to **v1.3** before this plan (constitution I). Decisions R1–R18 are in
[research.md](./research.md). Other artifacts: [data-model.md](./data-model.md),
[contracts/](./contracts/endpoints.md) and [quickstart.md](./quickstart.md).

## Technical Context

- **Languages and dependencies**: TypeScript 5.9/6, with **no new dependencies**.
- **Storage**: PostgreSQL, with 3 tables and 4 enums in one migration `<ts>_treatment_plans`.
  - Indexes from §19 v1.3.
  - Foreign keys on the reserved `procedures.treatment_plan_id` / `planned_procedure_id` columns, after
    nulling values stored since 009.
- **Redis**: no new cache keys. Patient profile invalidation is reused, and the audit queue is unchanged.
- **Testing**: Jest + Supertest (`server/tests/treatment-plans/*`, Redis required) and Vitest + RTL
  (`client/src/test/pages/*`, `client/src/test/components/treatment-plans/*`, extended dental and page tests).
- **API surface**: 17 new endpoints. Four existing ones change behaviour: encounter procedure
  create/update, encounter cancel, dental teeth and the patient timeline.
- **Code layout**:
  - 1 new server module.
  - 2 new shared modules: `planned-work.ts` and `money.ts`.
  - 1 extended shared module: `clinical-hooks.ts`.
  - 1 extracted helper: `permissionService.isApprover`.
  - 2 new client pages, about 9 feature components, and an extended odontogram.
- **Constitution**: principles I–IX all apply.
- **Targets**:
  - The plan page loads in one request, under 2 s for 50 items (SC-007).
  - Reaching an automatic plan status takes no extra client step (SC-002).
  - Totals are exact after every write (SC-003).

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design — result unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities/endpoints/transitions match | ✅ | §11 entities with **every** v1.3 field (no extra columns: `created_by` deliberately not added); all 14 §11 endpoint paths verbatim + v1.3 `POST /treatment-plans/:id/amend`, `POST /treatment-phases/:id/procedures/bulk` + §7 `GET /patients/:id/treatment-plans`; state machine incl. the v1.3 correction edge; rules 1–16; §18 summary v1.3; §19 v1.3 indexes; §20 rows + v1.3 note; §21 edge cases 1–4. The deviations found while specifying (acknowledgment/cancellation/amendment fields, phase timestamps + soft delete, optional `service_id`, `source_planned_procedure_id`, correction transition, rule 6 wording, receptionist read) were recorded by amending `docs/mvp-specification-v1.md` to **v1.3** before this plan |
| II | `phases.md` items identified | ✅ | Phase 3 lines 63–66 (Treatment Plan CRUD; Treatment phases & planned procedures; Treatment plan state machine; Link procedures to planned procedures), annotated "specified — feature 011" |
| III | en + ar for every string; `req.t()` | ✅ | server `errors.*` (≈16 keys, list in [contracts/endpoints.md](./contracts/endpoints.md#new-server-translation-keys-en--ar)), `messages.*` (14), `fields.*`; client namespaces `treatment_plans.*` (list), `treatment_plan.*` (detail, dialogs, statuses, acknowledgment), additions to `dental.*` (`legend.planned`, `planned.*`, `work_view.*`), `encounter.procedure.from_plan*`, `patient_profile.treatment_plans*`, `timeline.treatment_plan`, `nav.treatment_plans`; parity tests in both workspaces |
| IV | No raw form/button tags; new primitives in `components/ui/` | ✅ | pages/dialogs use Modal, Table family, Card/DetailCard, Select, Input, Textarea, FormField, Badge, Button, FilterBar, Pagination, EmptyState, Alert — **no new primitive** (the view selector reuses the button-group pattern); SVG styling via token utilities (`stroke-primary`, `fill-primary-light`, …) |
| V | All responses through `utils/response.ts` | ✅ | `successResponse` / `createdResponse` only; `warnings` / `superseded_items` travel inside `data` |
| VI | Layers, validator on every write, migration, typed enums | ✅ | `treatment-plan.{routes,controller,service,repository,validator,constants,hooks,timeline}.ts`; Prisma only in the repository (row lock via `$queryRaw` there); validators on all 14 write routes; migration via `prisma migrate dev`; 4 Prisma enums; cross-module helpers in `shared/` (`clinical-hooks`, `planned-work`, `money`) and `permissionService.isApprover` replaces the private `OVERRIDE_ROLES` (no duplication) |
| VII | JWT + §20 RBAC on every route; audit every write | ✅ | `authenticate` + `requirePermission('treatment_plans','read'|'write')` on all 17 routes; approver checks in the service (R6); plan link additionally requires `treatment_plans:write` in the before-hook; planned chart data and timeline items only with `treatment_plans:read`; audit registry (`treatment-plans` is a **sensitive read**, §17) + parent-scoped `nested` map + item routes answering with the item so the middleware records the right id/diff (R11) + direct `auditService.record` for automatic changes, cascades (plan cancel, draft phase removal, amendment closure), bulk and manual-link writes |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | UUID PKs; `created_at`/`updated_at` on all three tables; plans are never deleted (cancelled), phases/items soft-deleted in drafts only; list scoped to the caller's branch, every read/write scoped by organisation through `branch.organization_id`; price snapshot from service into the item, and from the item into the encounter procedure; §19 v1.3 indexes in the introducing migration |
| IX | Tests for acceptance criteria, transitions and §21 edge cases | ✅ | R18: every US1–US7 scenario and spec edge case mapped to `tests/treatment-plans/*`; `state-machine.test.ts` enumerates every valid plan/phase/item edge and rejects the rest; §21 TP edge cases 1–4 each tested (price lock, amendment, standalone procedure, partial completion + cancel); concurrency test (two completions, one plan); RBAC replay + 17 routes; client tests for pages, dialogs, planned layer, view persistence, plan picker, profile section |
| — | New runtime dependencies justified | ✅ | none added |

**Gate result**: PASS (no Complexity Tracking entries).

### Known-drift impact

None extended. The free-text `Service.status` drift (→ 013) is read-only here: the plan's service picker
filters on `status=active`, as the 009 procedure picker does.

## Research decisions (summary; full text in research.md)

- **R1**: one module `treatment-plan` with four routers. The patient sub-router is mounted before `/patients`.
- **R2**: clinical-hooks v2.
  - Procedure contexts carry the link.
  - The before-hook returns derivations (`treatment_plan_id` and `planned_kind`).
  - The after-hook gets `previous` and `derived`.
  - New `onEncounterCancelled` hook.
  - The client's `treatment_plan_id` is ignored.
- **R3**: `planned_procedures.procedure_id` (unique) is the authoritative link. The procedure columns become
  FKs; values stored since 009 are nulled first.
- **R4**: the reconcile is idempotent. Each affected plan gets one transaction that locks the plan row and
  recomputes from persisted state, so it heals itself.
- **R3**: also, a closed plan (cancelled, or an original whose amendment has ever been accepted) has the reverted
  item cancelled rather than reopened, and a cancelled encounter never completes an item.
- **R5**: the state machines are data (`PLAN_TRANSITIONS`, `ITEM_TRANSITIONS`, each with an `assert…`
  guard) plus the pure functions `derivePlanStatus` (with a `closed` flag) and `derivePhaseStatus`.
- **R6**: `editPolicy(status, isApprover, op)` covers eight field groups (`header`, `itemNotes`,
  `itemProvider`, `schedule`, `content`, `prices`, `removeItem`, `removePhase`), each refused with one
  mapped error. `op` (`create | update`) lets approvers price a new item on an accepted plan.
  Approver means Owner/Admin through `permissionService.isApprover`.
- **R7**: `shared/money.ts` (`roundMoney`, `money`) is shared with encounters.
- **R8**: totals are stored and recomputed in the same transaction. The discount bound is refused on
  explicit draft/presented edits and clamped (with an audit entry) on locked plans and cascades, so
  `total_final` is never negative.
- **R9**: plan numbers are `TP-` + 5 digits from the `treatment_plans` sequence, `@unique`.
- **R10**: amending copies open items and records their source. At most one amendment may be pending.
  Accepting it closes the original and reports superseded items.
- **R11**: the audit registry gets three resources (opening a plan is a sensitive read) and a
  parent-scoped `nested` map. Automatic changes are recorded directly. The audit diff compares
  Decimal and date values by value.
- **R12**: the `shared/planned-work.ts` registry adds `planned` to each tooth in the dental teeth
  response, only for plan readers.
- **R13**: timeline sources get an optional `permission`. The `treatment_plan` source is gated.
- **R14**: the plan detail is a single aggregate query. The patient list has a `linkable=true` variant
  for the encounter picker.
- **R15**: validation reuses `shared/teeth`, the provider rule, the inactive-patient key and date helpers.
- **R16**: client API module, 2 pages, feature components in `components/treatment-plans/`, and no new
  primitive.
- **R17**: the planned layer comes from a new `plannedWorkOf` helper, which handles implants and pontics
  on missing teeth and draws an extraction without the marker. It uses a dashed `stroke-primary` line and
  `fill-primary-light`. The legend entry is gated by `showPlanned`, and the view is stored in
  `dental.workView`.
- **R18**: test plan for server and client.

## Project Structure

### Documentation (this feature)

```text
specs/011-treatment-plans/
├── plan.md  research.md  data-model.md  quickstart.md  checklists/requirements.md
└── contracts/{endpoints.md, clinical-hooks.md, odontogram-planned.md}
```

### Source Code (repository root)

```text
docs/mvp-specification-v1.md                               # v1.3 (done before this plan)
server/prisma/schema.prisma                                # 3 models + 4 enums + FK relations on procedures + back-relations
server/prisma/migrations/<ts>_treatment_plans/migration.sql
server/src/shared/clinical-hooks.ts                        # v2 contexts, derivations, onEncounterCancelled (contracts/clinical-hooks.md)
server/src/shared/planned-work.ts                          # registerPlannedWorkSource / loadPlannedWork (R12)
server/src/shared/money.ts                                 # roundMoney, money (R7)
server/src/modules/treatment-plan/treatment-plan.{routes,controller,service,repository,validator,constants,hooks,timeline}.ts
server/src/modules/encounter/encounter.{service,constants,validator}.ts   # derivations, previous, cancel hook, drop client treatment_plan_id, money helpers
server/src/modules/dental/dental.service.ts                # planned per tooth (R12), kind fallback via derived.planned_kind (FR-018)
server/src/modules/patient/{patient.timeline,patient.service,patient.controller}.ts   # permission-gated sources (R13)
server/src/modules/permission/permission.service.ts        # isApprover (R6)
server/src/modules/appointment/appointment.service.ts      # use isApprover instead of private OVERRIDE_ROLES
server/src/modules/audit/{audit.registry,audit.constants,audit.service}.ts   # 3 resources, `nested` map, value-aware diff (R11)
server/src/config/locales/{en,ar}/translation.json
server/src/app.ts                                          # mount /patients/:patientId/treatment-plans (before /patients), /treatment-plans, /treatment-phases, /planned-procedures
server/tests/treatment-plans/{state-machine,plans,items,lifecycle,link,amend,chart,bulk,timeline}.test.ts
server/tests/rbac/matrix.test.ts                           # + 17 routes, plan fixtures
server/tests/dental/registry.test.ts                       # entity types
server/tests/audit/*                                       # resolver: nested map

client/src/api/treatment-plans.ts                          # types + endpoint helpers
client/src/api/dental.ts                                   # PlannedToothItem, Tooth.planned
client/src/pages/{TreatmentPlans,TreatmentPlan}.tsx
client/src/components/treatment-plans/{PlanFormDialog,PhaseDialog,PlannedProcedureDialog,AcceptPlanDialog,CancelPlanDialog,CompleteItemDialog,PatientPlansSection,EncounterPlansCard,PlanTeethDialog}.tsx, status.ts
client/src/components/dental/{Odontogram,DentalChartSection,ToothPanel,SelectionCard}.tsx, work.ts   # planned layer, view selector, panel card, plan action
client/src/components/encounters/ProcedureDialog.tsx       # inline "From treatment plan" picker
client/src/pages/{Encounter,PatientProfile}.tsx            # plans card / section, timeline plan items
client/src/layout/navigation.ts, client/src/App.tsx        # sidebar entry + guarded routes
client/public/locales/{en,ar}/translation.json
client/src/test/pages/{TreatmentPlans,TreatmentPlan}.test.tsx (+ Encounter, PatientProfile extended)
client/src/test/components/treatment-plans/*.test.tsx
client/src/test/components/dental/{Odontogram,DentalChartSection}.test.tsx (extended), work.test.ts (extended)
client/src/test/components/dental/{ToothPanel,SelectionCard}.test.tsx   # new
```

**Structure Decision**: this is a web application built from the existing `server/` and `client/`
workspaces. Treatment plans are one new server module and one new client component folder, following
the 009/010 layout. Cross-module effects travel only through `shared/` seams.

## Complexity Tracking

None: no new runtime dependency, no new UI primitive and no constitution deviation.

The small refactors are what principle VI requires, not exceptions to it:
- the shared money helpers;
- `isApprover`;
- the audit `nested` map;
- the clinical-hooks v2 fields.
