# Implementation Plan: Workflow Power Tools

**Branch**: `015-workflow-power-tools` | **Date**: 2026-09-29 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/015-workflow-power-tools/spec.md`. The audit source is
`docs/audits/2026-09-27-step-audit.md` (18 step items owned by 015 — the large parts of patterns P4 and P6).

## Summary

The larger step reductions: branch set-up in series (copy/apply hours, holiday ranges, holiday copy), sign-in after a
password reset, roles copied from another role, *Next available*, a calendar that shows every working doctor and
shades unavailable time, drag-to-reschedule, booking from a waitlist entry, inline registration in the booking dialog,
bulk tooth status, *Treat* from a condition, planning from the single-tooth panel, the signed acceptance filed from the
Accept dialog, archive with *Undo*, and tooth markers for X-rays/photos.

**Server changes**:
- MVP v1.7 migration: `waitlist_entries.appointment_id` (unique FK) and `treatment_plans.acknowledgment_document_id`.
- 6 new routes: hours copy, holiday range, holiday copy, next available, bulk tooth status, per-tooth document counts.
- 7 extended routes: working-hours PUT (`apply_to_matching`), reset-password (returns a session), roles POST
  (`copy_from_role_id`), calendar (availability + all columns), appointments POST (`waitlist_id`, ignores
  `rescheduled_from`), reschedule (atomic, self-overlap tolerant, own-scope provider check), plan accept
  (`acknowledgment_document_id`); waitlist list returns the booked appointment.
- Availability caches cleared on every hours/holiday write.

**Client changes**:
- Kit: `Toast` action button; `.cal-unavailable` effect.
- New components: `QuickPatientDialog`, `RescheduleConfirmDialog`; drag and drop and shading in `CalendarGrid`.
- The per-screen actions listed in [contracts/ui.md](./contracts/ui.md).

The MVP spec was amended to **v1.7** before this plan (commit `57d526e`, constitution I). Decisions R1–R18 are in
[research.md](./research.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9, Express 5, Prisma 5; client TypeScript 6, React 19, React Router
  7.18 data router, Vite 8, Tailwind 4 tokens.
- **Dependencies**: none added (drag and drop uses native HTML5 events — research R9).
- **Storage (PostgreSQL)**: one hand-written, data-preserving migration `<ts>_workflow_power_tools` (two nullable FK
  columns, one unique index) — [data-model.md](./data-model.md).
- **Redis**: no new keys; `invalidateAvailability(branchId)` clears the existing `slots:{branch}:` and
  `appt:{branch}:` prefixes on hours/holiday writes.
- **Transactions**: hours copy/apply, holiday range/copy, bulk tooth status, role copy, reschedule (create + cancel
  under the provider/date advisory lock), booking + waitlist entry.
- **Testing**: server Jest + Supertest (`clinic_system_test`, Redis DB 1) — one run at a time; client Vitest + RTL
  (drag events with a stub `dataTransfer`).
- **API surface**: 6 new routes, 7 extended ([contracts/endpoints.md](./contracts/endpoints.md)).
- **Targets**: SC-001 18/18 step items at or below the audit's *Next*; SC-003 100% of self-overlapping moves succeed;
  SC-005 0 offered-then-refused actions; SC-006 all-or-nothing multi-item writes with one audit entry per item;
  full suites green.
- **Performance**: next-available is 5 queries for a 60-day horizon (R6); calendar availability adds 5 queries per
  request (hours, schedules of shown providers, holidays, recurring holidays, rooms) regardless of the number of days.
- **Constraints**: low-memory machine — one server Jest run at a time; `prisma generate` needs the dev server stopped
  (Windows EPERM).

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design; the result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; entities, endpoints and rules match the MVP spec | ✅ | The spec cites §5–§8, §10, §11, §16, §17, §20. MVP **v1.7** (commit `57d526e`) adds the two fields, the six routes, the extended payloads and rules §5 8–10, §6 10–11, §8 10–13, §10 9–10, §11 3, §16 14, the §19 index and §20 notes *before* this plan. |
| II | `phases.md` items identified | ✅ | Phase 6 "UI/UX polish" (partial) — its ⚠ progress note gains 015. |
| III | New strings keyed in `en` **and** `ar`; API messages via `req.t()` | ✅ | ~60 client keys and ~12 server keys (`messages.*`, `errors.*`) in both languages; `locales.test` parity on both sides. |
| IV | No raw form or button tags; new primitives in `components/ui/` | ✅ | `Toast` gains its action in the kit; shading is a kit effect utility; drag wrappers are `div`s around kit `Button`s (no raw button); `QuickPatientDialog` and `RescheduleConfirmDialog` compose kit components. |
| V | All responses through `utils/response.ts` | ✅ | New controllers use `successResponse` / `createdResponse`. |
| VI | Routes → controller → service → repository; a validator on every write; migration committed; typed enums | ✅ | Each new route follows its module's layers; validators for copy, range, holiday copy, bulk status, `apply_to_matching`, `copy_from_role_id`, `waitlist_id`, `acknowledgment_document_id`; `next-available` and tooth counts validate their query/params; statuses from Prisma enums; the migration is hand-written and committed. |
| VII | JWT + RBAC per §20; audit entries for writes | ✅ | Every new route sits behind `authenticate` + `requirePermission` with an existing grant (§20 v1.7 note); `waitlist_id` adds the Update check; reschedule adds the own-scope provider check. Four-segment routes record one audit entry per item in the service (research R1, R2, R12); reset records `update` + `login`. |
| VIII | UUIDs, timestamps, soft delete, org/branch scoping, §19 indexes | ✅ | Two FK columns on existing tables (timestamps unchanged); every operation scopes by organisation (holiday copy checks both branches, role copy the source role, waitlist the entry's branch); unique index on `waitlist_entries.appointment_id` per §19 v1.7. Nothing hard-deletes medical records (working-hour rows are configuration, deleted as today). |
| IX | Tests for acceptance criteria, transitions and §21 edge cases | ✅ | Server tests per contract incl. all-or-nothing rollbacks, audit counts, cache clearing, own-scope refusals, waitlist race; the §20 replay gains the six routes; client tests per FR scenario and edge case (drag rules, shading, undo, inline registration, next-available none). |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/015-workflow-power-tools/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md            # /speckit-tasks
```

### Source code (touched)

```text
server/
  prisma/schema.prisma                                        # WaitlistEntry.appointment_id, TreatmentPlan.acknowledgment_document_id
  prisma/migrations/<ts>_workflow_power_tools/migration.sql   # hand-written
  src/shared/cache.ts                                         # invalidateAvailability
  src/modules/working-hours/*                                 # copy route, apply_to_matching, pure day validation, SVC audit
  src/modules/holiday/*                                       # range + copy routes, SVC audit
  src/modules/auth/{auth.service,auth.controller}.ts          # openSession, reset returns a session, SVC audit
  src/modules/role/{role.service,role.repository,role.validator}.ts   # copy_from_role_id
  src/modules/appointment/{appointment.service,appointment.repository,appointment.availability,appointment.validator,
                           appointment.routes,appointment.controller,appointment.constants}.ts
                                                              # next-available, calendar availability, reschedule, waitlist_id
  src/modules/waitlist/{waitlist.repository,waitlist.constants}.ts    # appointment include, conditional booked update
  src/modules/dental/{dental.routes,dental.controller,dental.service,dental.repository,dental.validator}.ts   # bulk status
  src/modules/treatment-plan/{treatment-plan.service,treatment-plan.validator,treatment-plan.repository}.ts # acknowledgment document
  src/modules/document/{document.routes,document.controller,document.service,document.repository}.ts       # tooth counts
  src/config/locales/{en,ar}/translation.json
  tests/…                                                     # see research R18
client/src/
  components/ui/Toast.tsx, styles/effects.css, pages/dev/Gallery.tsx
  api/{appointments,waitlist,branches,auth,roles,dental,treatment-plans,documents,patients}.ts
  components/appointments/{BookAppointmentDialog,CalendarGrid,RescheduleConfirmDialog(NEW)}.tsx
  components/patients/{PatientPicker,QuickPatientDialog(NEW)}.tsx
  components/dental/{SelectionCard,ToothPanel,DentalChartSection,Odontogram,work}.ts(x)
  components/encounters/ProcedureDialog.tsx
  components/treatment-plans/AcceptPlanDialog.tsx
  components/documents/{DocumentViewer,PatientDocumentsSection}.tsx
  pages/{Appointments,Waitlist,Encounter,TreatmentPlan,ResetPassword,AdminRoles,AdminBranchSettings}.tsx
  test/…                                                      # per-FR cases
client/public/locales/{en,ar}/translation.json
```

**Structure decision**: the existing web-app layout. New dialogs live with their feature (`components/appointments`,
`components/patients`); the kit gains only the toast action and one effect utility; the per-tooth document counts
stay in the document module and reach the chart through the client (module boundaries — research R17).

## Implementation order (for `/speckit-tasks`)

1. **Foundation**: migration + schema, `invalidateAvailability`, `Toast` action + gallery, `.cal-unavailable`,
   client API helpers, locale keys.
2. **P1 stories**: US1 (next available, calendar availability + columns + shading, waitlist *Book*, inline
   registration), US2 (atomic self-tolerant reschedule server-side first, then drag + confirm).
3. **P2 stories**: US3 (bulk status, *Treat*, single-tooth *Plan*, tooth markers), US4 (signed acceptance, archive
   with *Undo*, row *Restore*).
4. **P3 stories**: US5 (hours copy/apply, holiday range/copy, cache clearing), US6 (reset session, role copy).
5. **Polish**: §20 replay + auth-matrix entries, full suites + lint + build, migration rehearsal, quickstart walk
   with step recounts (EN, AR), docs (phases.md, status report, backlog, CLAUDE.md), merge.

## Complexity Tracking

No constitution violations to justify.
