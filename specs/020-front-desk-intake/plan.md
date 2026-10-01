# Implementation Plan: Front-Desk Intake

**Branch**: `020-front-desk-intake` | **Date**: 2026-10-01 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `specs/020-front-desk-intake/spec.md`, clarified 2026-10-01: nine intake
values, intake visibility limited by right, follow-up rows hidden after 12 months overdue, corrections from the
appointment while the visit is in progress. The branch has `master` merged in (019 included). Features 021 and 022
are stacked on this branch and build on it (research R11).

## Summary

The front desk gets two things:
- a **visit intake** (blood pressure, pulse, respiratory rate, temperature, oxygen saturation, blood sugar, weight,
  height, note; body-mass index derived). The receptionist records it on the patient's appointment, the doctor or
  assistant in the visit. Both read the same record, so the visit shows it with no re-typing;
- a read-only **follow-up list** of completed visits whose follow-up was requested, with a *Book follow-up*
  action and no clinical content.

The server gains one table, two permissions, two modules and five routes. The client gains an intake dialog shown
in the appointment dialog and in the visit's *Complaint* step, a summary row, and a *Follow-ups* page. The MVP
spec was amended to **v1.15** before this plan (commit `e5cd54a`). Decisions R1–R11 are in
[research.md](./research.md).

## Technical Context

- **Language / versions**: server TypeScript 5.9 on Node, Express 5, Prisma 5, PostgreSQL 15, Redis 7. Client
  TypeScript 6, React 19, Vite 8, Tailwind 4 tokens.
- **Dependencies**: none added.
- **Storage**: one new table `visit_intakes`, one new enum, one new index on `encounters`
  ([data-model.md](./data-model.md)).
- **Testing**: server Jest + Supertest against the test database; client Vitest + RTL.
- **API surface**: five new routes ([contracts/endpoints.md](./contracts/endpoints.md)). No existing response
  changes.
- **Targets**:
  - SC-001: a full intake in under 90 s.
  - SC-002: 0 re-typing and 0 extra clicks for the doctor.
  - SC-003: a follow-up booked in at most 3 clicks from the list.
  - SC-004: no clinical content reaches a receptionist (matrix and response-shape tests).
  - SC-005: every out-of-range value refused with the field and its range.
  - SC-006: no visit blocked by a missing intake.
- **Constraints**:
  - The appointments day list is cached for 60 s for all users, so the intake is never embedded in appointment
    responses (research R3).
  - `createEncounter` is not transactional and swallows hook errors, so nothing is written when a visit starts
    (research R2).
  - The encounter module must not import the intake module (clinical-hooks seam); the intake module imports the
    appointment and encounter services.

## Constitution Check

*Evaluated before Phase 0 and re-evaluated after Phase 1 design. The result is unchanged.*

| # | Gate | Result | Evidence |
|---|---|---|---|
| I | Spec §§ cited; behaviour matches the MVP spec | ✅ | The spec cites §7, §8, §9, §20. MVP **v1.15** (commit `e5cd54a`) adds the `VisitIntake` entity, §9 rules 17–19, the endpoints, §19 indexes, §20 rows and §21 cases **before** this plan. |
| II | `phases.md` items identified | ✅ | Phase 6 "UI/UX polish" (front-desk workflow). A line "Front-desk intake" is added to `phases.md` in the first task and ticked in the last. |
| III | Strings in `en` **and** `ar` | ✅ | Client keys `intake.*`, `follow_ups.*`, `nav.follow_ups`, `resources.follow_ups`, `actions.record_intake`; server keys in `errors`, `messages`, `validation`, `fields` (contracts/ui.md §7). Parity is checked by both `locales` tests. |
| IV | No raw form or button tags; primitives in `components/ui/` | ✅ | The dialog, cards and page compose kit components (`Modal`, `Input`, `Textarea`, `SegmentedControl`, `Card`, `Table`, `FilterBar`, `Chip`, `Badge`, `Pagination`, `EmptyState`, `Skeleton`). No new kit component. |
| V | Responses through `utils/response.ts` | ✅ | All five routes use `successResponse` / `createdResponse`. |
| VI | Layering, validators, migrations | ✅ | routes → controller → service → repository in both modules; every write has a validator; one recorded migration (`prisma migrate dev`), never `db push`. |
| VII | JWT + RBAC per §20; audit | ✅ | Every route is authenticated and guarded (research R3); the two new pairs are in `config/permissions.ts` and the data step; writes and the appointment-side read are audited by the service (research R6). |
| VIII | Data rules | ✅ | UUID PK, `branch_id` scoping, timestamps, snake_case plural table, §19 indexes. No soft delete because rows are never deleted (research R1). |
| IX | Tests | ✅ | Research R10: rules, both intake routes, audit, follow-up list and sources, grants, the two matrix tests, and the client components and pages. |
| — | New runtime dependencies justified | ✅ | None. |

## Project Structure

### Documentation (this feature)

```text
specs/020-front-desk-intake/
├── spec.md, plan.md, research.md, data-model.md, quickstart.md
├── contracts/endpoints.md, contracts/ui.md
├── checklists/requirements.md
└── tasks.md                     # /speckit-tasks
```

### Source code (touched)

```text
server/prisma/schema.prisma                                   # GlucoseTiming, VisitIntake, back-relations, encounters index
server/prisma/migrations/<ts>_visit_intake/migration.sql      # + CHECKs + permission data step
server/src/config/permissions.ts                              # encounters:record_intake, follow_ups:read
server/src/shared/intake.ts                                   # NEW: INTAKE_FIELDS, bmi, isEmptyIntake
server/src/modules/intake/intake.{routes,controller,service,repository,validator,constants}.ts        # NEW
server/src/modules/follow-up/follow-up.{routes,controller,service,repository,validator,sources}.ts     # NEW
server/src/modules/audit/{audit.registry.ts,audit.constants.ts}   # selfAudited, readSubs, visit_intake
server/src/app.ts                                             # three mounts
server/src/config/locales/{en,ar}/translation.json
server/tests/fixtures/intake-reference.json                   # NEW (copied to the client)
server/tests/intake/{rules,appointment-intake,encounter-intake,audit}.test.ts                          # NEW
server/tests/follow-ups/{list,sources}.test.ts                # NEW
server/tests/migrations/visit-intake-grants.test.ts           # NEW
server/tests/architecture/auth-matrix.test.ts, server/tests/rbac/matrix.test.ts

client/src/api/{intake,follow-ups}.ts                         # NEW
client/src/components/intake/{intake.ts,IntakeDialog.tsx,IntakeValues.tsx,AppointmentIntakeSection.tsx,
                              EncounterIntakeCard.tsx}        # NEW
client/src/components/appointments/AppointmentDialog.tsx      # the intake section and action
client/src/components/encounters/VisitSummaryCard.tsx         # one row
client/src/pages/Encounter.tsx                                # the card in #step-complaint, intake state
client/src/pages/FollowUps.tsx                                # NEW
client/src/App.tsx, client/src/layout/navigation.ts           # route and nav entry
client/public/locales/{en,ar}/translation.json
client/src/test/fixtures/intake-reference.json                # copy of the server fixture
client/src/test/components/intake/*.test.ts(x), client/src/test/pages/{FollowUps,Encounter}.test.tsx,
client/src/test/components/encounters/VisitSummaryCard.test.tsx, client/src/test/layout/* (navigation)
```

**Structure decision**:
- The intake and the follow-up list are separate server modules because they share no code and have different
  guards. The follow-up list owns a small source registry so 021 can add recall rows without editing it.
- Client intake pieces live in `components/intake/`, used by the appointment dialog and the visit page.

## Implementation order (for `/speckit-tasks`)

1. **Foundation**: the `phases.md` line, schema and migration with the data step, the permission rows and the
   grants test, `shared/intake.ts` with its fixture and client mirror, the audit registry change, both module
   skeletons mounted and registered in the two matrix tests, the client API files and every locale key.
2. **US1 (P1), intake at the desk**: the appointment routes, `IntakeDialog`, `IntakeValues`,
   `AppointmentIntakeSection` in the appointment dialog.
3. **US2 (P1), intake in the visit**: the visit routes, `EncounterIntakeCard` in *Complaint*, the summary row.
4. **US3 (P2), follow-ups**: the list service with its source registry, the page, the nav entry and the booking
   hand-off.
5. **US4 (P3), patient file link**: the link in the dialog (a small addition to US1's dialog, kept as its own
   task so US1 can ship without it).
6. **Polish**: full suites, lint and build; the migration rehearsal; the EN/AR quickstart walk; docs.

## Complexity Tracking

There are no constitution violations to justify.
