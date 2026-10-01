---
description: "Task list for 020 front-desk intake"
---

# Tasks: Front-Desk Intake

**Input**: design documents in `specs/020-front-desk-intake/`:
- plan.md
- spec.md (clarified 2026-10-01)
- research.md (R1–R11)
- data-model.md
- contracts/endpoints.md and contracts/ui.md
- quickstart.md

MVP spec v1.15 is commit `e5cd54a`. `master` (with 019) is merged into this branch.

**Tests**: required (constitution IX). Write each story's tests first and see them fail.

**Organization**: by the spec's user stories. FR, MVP rule (§9 r17–r19) or research (R#) IDs are in brackets.

**Constraints**:
- Run one server Jest run at a time (`npx jest --runInBand --forceExit`). Stop the API dev server before
  `prisma generate`.
- Tests that create a patient through `POST /patients` send `gender` and `date_of_birth` (required since v1.13 /
  v1.14). Tests that seed patients with Prisma are unaffected.
- Put every UI string in `client/public/locales/{en,ar}` and every API message in
  `server/src/config/locales/{en,ar}`.
- Use kit components and token classes only.
- Add every new route to `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts` and to `ROUTES` in
  `server/tests/rbac/matrix.test.ts`, in the task that creates it.
- The encounter and appointment modules must not import the intake module. The intake module imports their
  services (R3).
- Names in research R11 are a contract for 021 and 022. Do not rename them.
- Do not edit `specs/README.md` on this branch: the renumbered backlog lives on the 021 branch.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline:
  - Confirm Postgres and Redis are up and the server and client suites, lint and build are green on this branch.
  - Record the `role_permissions` count per organisation in the scratchpad.
  - Add to `phases.md`, under Phase 6: `- [ ] Front-desk intake — visit intake (vital signs, body measures, BMI)
    recorded on the appointment or in the visit, and the receptionist's follow-up list (feature 020, MVP v1.15)`.

  Baseline 2026-10-01: server 92 suites / 1470 tests green, lint and build green; client lint and build green,
  client suite 97 files / 926 tests with 925 green in the full parallel run (one `DentalChartSection` lazy-chart
  case timed out under load and passed when its file was run alone: 33 of 33). `role_permissions`: 153 for the
  one organisation of the dev DB.

---

## Phase 2: Foundational

**Purpose**: schema and permissions, the shared rules with a parity fixture, the audit registry change, both
module skeletons, and the client API and locale keys.

- [X] T002 Schema and migration [data-model.md, R1]:
  - In `server/prisma/schema.prisma`:
    - enum `GlucoseTiming`;
    - model `VisitIntake` (`@@map("visit_intakes")`) with the columns, uniques and index in data-model.md;
    - back-relations on `Branch`, `Patient`, `Appointment` (`intake`), `Encounter` (`intake`) and `User` (recorder,
      updater);
    - `@@index([branch_id, follow_up_needed, follow_up_date])` on `Encounter`.
  - Run `npm run prisma:migrate -- --name visit_intake`.
  - Append by hand to the migration: the three CHECK constraints, then the permission data step after a
    `-- DATA STEP` comment (`encounters:record_intake`, `follow_ups:read`, system-role grants per data-model.md,
    `ON CONFLICT DO NOTHING`).
  - Deploy to the test DB, run `prisma generate`, and check `prisma migrate diff` is empty.

  Done as `20261001113728_visit_intake`. The migration was created with `--create-only`, the CHECKs and the data
  step were appended, and only then was it applied (so the applied checksum is the final file). Timestamps are
  `TIMESTAMP(3)` like every other table (the 019 precedent), not `timestamptz`.
- [X] T003 [P] Permissions [FR-007, FR-015, FR-019]:
  - `server/src/config/permissions.ts`: the two rows of data-model *Permissions*.
  - Client labels `resources.follow_ups` and `actions.record_intake` in both locales.
  - Test `server/tests/migrations/visit-intake-grants.test.ts`, following `perio-grants.test.ts`:
    - existing organisations' system roles get the defaults (scopes included);
    - running the data step twice changes nothing;
    - custom roles gain neither pair.
- [X] T004 [P] `server/src/shared/intake.ts` [FR-002, FR-003, R5]:
  - exports `INTAKE_FIELDS`, `bmi`, `isEmptyIntake`.
  - also exports `INTAKE_FIELD_NAMES`, `isValidIntakeValue` (range and decimals of one field), `GLUCOSE_TIMINGS`
    and `MAX_INTAKE_NOTES`; each `INTAKE_FIELDS` entry carries its `unit` key. `bmi` answers `null` for a weight
    or height outside its range (spec edge case *Body-mass index*).
  - Fixture `server/tests/fixtures/intake-reference.json`: for each field its min, max, one value below, one above
    and one with too many decimals; body-mass-index cases (both present, one missing, rounding); empty-intake cases.
  - Test `server/tests/intake/rules.test.ts` against the fixture.
- [X] T005 [P] Client mirror `client/src/components/intake/intake.ts` and
  `client/src/test/components/intake/intake.test.ts`:
  - copy the fixture to `client/src/test/fixtures/intake-reference.json`;
  - assert identical `INTAKE_FIELDS`, `bmi` and `isEmptyIntake` results;
  - `parseNumber` folds Arabic-Indic digits and `٫` (R8).
- [X] T006 Audit registry [R6]:
  - `server/src/modules/audit/audit.registry.ts`: optional `selfAudited?: string[]`; `appointments` and
    `encounters` get `selfAudited: ['intake']`; `encounters` gets `readSubs: ['intake']`; `ENTITY_TYPES` gains
    `'visit_intake'`.
  - `server/src/modules/audit/audit.constants.ts` `resolveRoute`: a non-GET request on `/<route>/:id/<sub>` with a
    self-audited `sub` returns `null`.
  - Test in `server/tests/audit/` (next to the existing `resolveRoute` tests): `PUT /appointments/:id/intake` and
    `PUT /encounters/:id/intake` resolve to `null`; `GET /encounters/:id/intake` resolves to a read of the
    encounter; `GET /appointments/:id/intake` resolves to `null`; existing cases are unchanged.
  - The client label `audit.entities.visit_intake` in both locales.
- [X] T007 Module skeletons [R3]:
  - `server/src/modules/intake/`: `intake.routes` (two routers with `mergeParams`), `intake.controller`,
    `intake.service`, `intake.repository`, `intake.validator` (the body of contracts/endpoints.md *Saving*),
    `intake.constants` (`canSaveOnAppointment(appointment, today)`, `canSaveInVisit(encounter)`).
  - `server/src/modules/follow-up/`: `follow-up.routes`, `follow-up.controller`, `follow-up.service`,
    `follow-up.repository`, `follow-up.validator` (query), `follow-up.sources` (`registerFollowUpSource`,
    `FollowUpRow`, `FollowUpSource`).
  - `server/src/app.ts`: mount `appointmentIntakeRoutes` at `/api/v1/appointments/:appointmentId/intake` before
    `/api/v1/appointments`, `encounterIntakeRoutes` at `/api/v1/encounters/:encounterId/intake` before
    `/api/v1/encounters`, and `followUpRoutes` at `/api/v1/follow-ups`.
  - Server locale keys of contracts/ui.md §7 in both locales.
- [X] T008 [P] Client API and locales:
  - `client/src/api/intake.ts` and `client/src/api/follow-ups.ts` per data-model *Client types*.
  - Every client key of contracts/ui.md §7 in both locales; `locales.test` stays green.
  - Three keys were added to the §7 list while building the screens: `intake.glucose_timing.label` (the name of
    the *Fasting / Random* group), `intake.load_failed` and `follow_ups.retry` (the kit has no shared *Retry*).
  - Each API file exports its functions and also the object named in R11 (`intakeApi`, `followUpsApi`).

**Checkpoint**: migration applied with grants backfilled, the rules match on both sides, the audit middleware skips
the intake writes, and the modules are mounted.

---

## Phase 3: User Story 1 — The receptionist records the intake at the desk (Priority: P1) 🎯 MVP

**Goal**: record and correct an intake on the patient's appointment, with no access to the visit.

**Independent Test**: spec US1. Check a patient in, record an intake from the appointment as a receptionist, and
see the values with the body-mass index. The receptionist never reaches a visit.

### Tests for User Story 1 (write first)

- [X] T009 [P] [US1] `server/tests/intake/appointment-intake.test.ts` [FR-001, FR-002, FR-005, FR-006, FR-008,
  FR-009, §9 r17–r18]:
  - Record: 201 with the nine values, `bmi`, `glucose_timing` `random` by default, `recorded_by`; a partial intake
    (one value) and a note-only intake are accepted; an empty body gets 400 `errors.intake_empty`.
  - Replace: a second PUT returns 200, keeps one row, clears omitted fields and sets `updated_by`.
  - Validation: each field below and above its range and with too many decimals gets 400 `validation.out_of_range`
    with `{min, max}` on that field; diastolic ≥ systolic gets `validation.diastolic_below_systolic`; a
    `glucose_timing` without `blood_glucose` is stored as `null`.
  - State: a scheduled, confirmed or checked-in appointment of today is accepted; the same statuses on another day
    get 409 `errors.intake_not_editable`; `in_progress` is accepted; `completed`, `cancelled` and `no_show` get 409;
    an inactive patient gets 409 `errors.patient_inactive`.
  - Kept with its appointment (§21 cases 4–5): after the appointment is cancelled or marked no-show, GET still
    returns the intake; a new appointment of the same patient, and the appointment created by a reschedule, return
    `data: null`; two appointments of one patient on the same day each keep their own intake.
  - Scope: a doctor on another provider's appointment gets 404; a foreign organisation gets 404.
  - Reading: GET returns `data: null` before the first save and the intake after; a custom role with only
    `appointments:read` gets 403 on GET and PUT; the response has only the keys of data-model `Intake`.
  - Receptionist: can GET and PUT on the appointment; gets 403 on `GET /encounters/:id` and on both visit intake
    routes.
- [X] T010 [P] [US1] `server/tests/intake/audit.test.ts` [FR-005, FR-020, R6]:
  - the first save records `create visit_intake` with the values;
  - a changed save records `update visit_intake` with the before and after of the changed fields only;
  - an unchanged save records nothing;
  - a GET through the appointment that returns an intake records `read visit_intake`; a GET that returns `null`
    records nothing;
  - no `update appointment` entry is written by an intake save.
- [X] T011 [P] [US1] `client/src/test/components/intake/IntakeDialog.test.tsx` and `IntakeValues.test.tsx`
  [FR-001, FR-002, FR-003, SC-001, SC-005, contracts/ui.md §1–§2]:
  - Dialog: the fields in the contract's order with their range hints; focus starts on systolic; the blood-pressure
    pair is `dir="ltr"`.
  - Live body-mass index from weight and height; *Not enough data* without both.
  - Out-of-range and diastolic ≥ systolic show the field message and send nothing; an empty form shows
    `intake.empty`.
  - Arabic-Indic digits are accepted (`١٢٠` → 120).
  - The timing control is disabled without a blood-sugar value and defaults to *Random*.
  - Save calls the API for the given target (`appointment` or `encounter`) with `null` for cleared fields; server
    field errors show on the fields and keep the typed values; success toasts, calls `onSaved` and closes.
  - `initial` pre-fills the form and the title is *Edit intake*.
  - Values: each recorded value with its unit, the pressure as `120/80`, the timing mark, the body-mass index, the
    note, *Recorded by* and *Updated by*; values not recorded are not listed.
- [X] T012 [P] [US1] `client/src/test/components/intake/AppointmentIntakeSection.test.tsx` [FR-009, FR-012,
  contracts/ui.md §3]:
  - without the read right nothing renders and no request is made;
  - loading shows a skeleton, then the values or *No intake recorded*;
  - *Record intake* shows for a scheduled, confirmed or checked-in appointment of today and for an in-progress
    one, with `encounters:record_intake`; it is hidden on another day, on completed, cancelled and no-show
    appointments, and without the right;
  - after a save the section shows the new values and the label becomes *Edit intake*;
  - `AppointmentDialog` renders the section (one case in its existing test file).

### Implementation for User Story 1

- [X] T013 [US1] Server appointment routes in `intake.repository.ts` / `intake.service.ts` /
  `intake.controller.ts` / `intake.routes.ts` [R2–R6, contracts/endpoints.md]:
  - repository: `findByAppointment`, `findByEncounter`, `create`, `update`, `latestForPatient`;
  - service: `forAppointment(id)`, `getForAppointment(id, actor, scope)`, `saveForAppointment(id, body, actor,
    scope)`, `latestForPatient(patientId)`; the appointment is loaded through `appointmentService.getAppointment`;
    today is `nowInZone(branch.timezone).date`; the serializer adds `bmi`;
  - audit through `auditService.record` after the write, and for the appointment-side read;
  - guards per R3 (the appointment guard last on GET);
  - register the two routes in `auth-matrix.test.ts` and `rbac/matrix.test.ts` (with `MatrixCtx.appointmentId`).

  T009 and T010 pass.

  Notes:
  - `Branch` has no `timezone` column: today is `nowInZone(branch.organization.timezone).date`
    (`intake.repository.findBranchTimezone`), the same zone the appointment service uses.
  - The save functions answer `{ intake, created }` (the controller picks 201 or 200) and take an optional
    `meta` (IP address and user agent) for the audit entry.
  - A save that changes no value writes nothing and sets no `updated_by`.
  - T009 asserts the receptionist's 403 on the two visit intake routes, which T018 creates. Until then the visit
    router carries a router-level `encounters:read` guard, so the case is green here; T018 replaces it with the
    per-route guards of R3.
- [X] T014 [US1] `client/src/components/intake/IntakeDialog.tsx` and `IntakeValues.tsx` [contracts/ui.md §1–§2]:
  T011 passes.
- [X] T015 [US1] `client/src/components/intake/AppointmentIntakeSection.tsx` and its use in
  `client/src/components/appointments/AppointmentDialog.tsx` [contracts/ui.md §3]: T012 passes.

  The `AppointmentDialog` case lives in `client/src/test/pages/Appointments.test.tsx` (the dialog has no test
  file of its own). The test users in `client/src/test/mocks/api.ts` gained the v1.15 grants of their roles.

**Checkpoint**: quickstart steps 1–3 pass.

---

## Phase 4: User Story 2 — The doctor sees and edits the intake inside the visit (Priority: P1)

**Goal**: the visit shows the appointment's intake with no re-typing, and the doctor or assistant can record or
correct it there.

**Independent Test**: spec US2. Open a visit with an intake, see it in *Complaint* and *Summary*, edit a value;
open a visit without one and add it.

### Tests for User Story 2 (write first)

- [X] T016 [P] [US2] `server/tests/intake/encounter-intake.test.ts` [FR-004, FR-006, FR-007, FR-008, FR-020,
  §9 r17–r18, R2, R4]:
  - a visit started from an appointment with an intake returns that intake on GET with no write in between;
  - a save from that visit changes the same row (one row), sets `encounter_id`, and the appointment route returns
    the new values;
  - a correction through the appointment while the visit is in progress is returned by the visit route;
  - a visit without an appointment gets its own row keyed by `encounter_id`;
  - a visit cancelled and started again from the same appointment returns the appointment's intake, and a save
    re-stamps `encounter_id`;
  - a completed or cancelled visit gets 409 `errors.intake_not_editable` on PUT and still answers GET;
  - assistant: PUT and GET work on an in-progress visit of their branch and get 404 on a completed one;
  - doctor: 404 on another provider's visit;
  - receptionist: 403 on GET and PUT;
  - the patient timeline has no intake entry after a save.
- [X] T017 [P] [US2] Client [FR-010, FR-011, SC-002, SC-006, contracts/ui.md §4–§5]:
  - **`client/src/test/components/intake/EncounterIntakeCard.test.tsx`**: values or *No intake recorded*; *Record
    intake* / *Edit intake* only on an in-progress visit with `encounters:record_intake`; read-only on a completed
    or cancelled visit.
  - **`client/src/test/pages/Encounter.test.tsx`**: the card is inside `#step-complaint` and loads with the page;
    saving an intake changes no step tick and adds no warning; *Complete visit* works with no intake.
  - **`client/src/test/components/encounters/VisitSummaryCard.test.tsx`**: the *Intake* row shows the summary line
    or *Not recorded*, and its *Go to step* calls `onGoTo('complaint')`.

  One existing case of `Encounter.test.tsx` was narrowed, not weakened: *offers no Record to a user who cannot link
  procedures to plans* looked for any button named `/^Record/` on the whole page, and the *Complaint* step now has
  *Record intake*. The query is scoped to the *Plan* step, which is what the case is about.

### Implementation for User Story 2

- [X] T018 [US2] Server visit routes [R2–R4, contracts/endpoints.md]:
  - service: `forEncounter(encounter)` (R2 resolution), `getForEncounter(id, actor, access)`,
    `saveForEncounter(id, body, actor, access)`; the visit is loaded through `encounterService.getEncounter` with
    `widen` built from `record_intake` (R4);
  - register the two routes in `auth-matrix.test.ts` and `rbac/matrix.test.ts`.

  T016 passes.
- [X] T019 [US2] `client/src/components/intake/EncounterIntakeCard.tsx` and its use in
  `client/src/pages/Encounter.tsx` (inside `#step-complaint`, above the complaint card; the intake is held in page
  state and passed to the summary). `visitSteps.ts` and `summaryWarnings.ts` are not changed.
- [X] T020 [US2] `summaryLine(intake, t)` in `client/src/components/intake/intake.ts` and the *Intake* row in
  `client/src/components/encounters/VisitSummaryCard.tsx`. T017 passes.

**Checkpoint**: quickstart steps 4–7 pass. US1 and US2 together are the MVP.

---

## Phase 5: User Story 3 — The receptionist follows up cases (Priority: P2)

**Goal**: a read-only list of requested follow-ups with their booking state and a *Book follow-up* action.

**Independent Test**: spec US3. Complete a visit with a follow-up, find the row as a receptionist, book from it,
and see it as booked.

### Tests for User Story 3 (write first)

- [X] T021 [P] [US3] `server/tests/follow-ups/list.test.ts` [FR-014, FR-015, FR-016, §9 r19, R7]:
  - a completed visit with `follow_up_needed` is listed with patient, provider, date, note and `booking: null`; an
    in-progress visit is not;
  - a scheduled or confirmed appointment with that provider today or later makes `booking` that appointment (the
    earliest); a checked-in, completed or cancelled appointment, or one with another provider, does not;
  - a later completed visit of the same patient with the same provider removes the row;
  - inactive and deceased patients are left out;
  - order: dates ascending, rows without a date last; `overdue` is true for a past date;
  - a row more than 12 months past its date (and a no-date row whose visit is that old) is left out, and is
    returned with `older=true`;
  - `provider_id` and `not_booked` filter; `skip` / `take` paginate with the right `total`;
  - doctor: only own rows, and a different `provider_id` is ignored; assistant and accountant: 403;
  - the response rows have only the keys of data-model `FollowUpRow`.
- [X] T022 [P] [US3] `server/tests/follow-ups/sources.test.ts` [R7, R11]: a second source registered with
  `registerFollowUpSource` is merged, sorted with the built-in rows and paginated with them; a source that throws
  is logged and skipped.
- [X] T023 [P] [US3] `client/src/test/pages/FollowUps.test.tsx` and the navigation test [FR-014–FR-017, SC-003,
  contracts/ui.md §6]:
  - columns, the *Overdue* and *No date* marks, *Booked* with its date and *Not booked*;
  - the provider filter is hidden for an own-scope user; the *Not booked* and *Older* chips send the query;
  - *Book follow-up* shows only on a row that is not booked and with `appointments:create`, and navigates to
    `/appointments` with `bookPatient`, `providerId`, `type: 'follow_up'` and the date (today for a past or missing
    date);
  - loading, empty and failed states; pagination;
  - the nav entry and the route appear only with `follow_ups:read`.

### Implementation for User Story 3

- [X] T024 [US3] Server follow-up module [R7, contracts/endpoints.md]:
  - `follow-up.repository.ts`: the three queries;
  - `follow-up.sources.ts`: the registry and the built-in `follow_up` source;
  - `follow-up.service.ts`: run the sources, merge, filter, sort, paginate;
  - controller and route with `follow_ups:read`; own scope from `req.permission`;
  - register the route in `auth-matrix.test.ts` and `rbac/matrix.test.ts`.

  T021 and T022 pass.
- [X] T025 [US3] Client:
  - `client/src/pages/FollowUps.tsx` [contracts/ui.md §6];
  - the lazy route `/follow-ups` in `client/src/App.tsx` behind `RequirePermission follow_ups:read`;
  - the nav entry in `client/src/layout/navigation.ts`.

  T023 passes.

**Checkpoint**: quickstart steps 8–9 pass.

---

## Phase 6: User Story 4 — Allergies and chronic conditions one click from the desk (Priority: P3)

- [X] T026 [US4] Patient file link in `IntakeDialog` [FR-013, contracts/ui.md §1]:
  - test first in `IntakeDialog.test.tsx`: the link shows with `patients:read`, points to `/patients/:id`, opens
    in a new tab, and is absent without the right;
  - implement it.

**Checkpoint**: quickstart step 10 passes.

---

## Phase 7: Polish & Cross-Cutting

- [X] T027 Full suites [FR-018, FR-019, SC-004]:
  - `cd server && npx jest --runInBand --forceExit` (the whole suite) and `npm run lint && npm run build`;
  - `cd client && npm test && npm run lint && npm run build`.

  The token, design-system and locale guards stay green.

  2026-10-01, all green: server 99 suites / 1637 tests, lint (the one pre-existing warning), build; client 103
  files / 1015 tests (run as `npm test -- --maxWorkers=3` on a machine short on memory), lint (35 warnings, the
  baseline count, no errors), build.
- [X] T028 Migration rehearsal on a copy of the dev DB, starting from the T001 baseline (quickstart step 11):
  - the grants per data-model.md are present;
  - a second deploy changes nothing.

  Done on `clinic_system_rehearsal_020`, copied from the dev DB before the migration was created (a custom role
  was added to the copy): `role_permissions` 153 → 162, `permissions` 45 → 47, the nine grants with their scopes,
  no grant on the custom role, the three CHECKs and four indexes present; the second deploy applied nothing and
  changed no count; `prisma migrate diff` empty. The copy was dropped.
- [ ] T029 Quickstart walk `specs/020-front-desk-intake/quickstart.md`, steps 1–10, in English and Arabic (owner,
  manual), including the SC-001 (under 90 s) and SC-003 (3 clicks) timings. Record it in `docs/status-report.md`.

  Not done by the worker: it is the owner's walk, listed as M28 in `docs/status-report.md` §4.
- [X] T030 Docs:
  - `phases.md`: tick "Front-desk intake".
  - `docs/status-report.md`: what was built, what was verified, what the owner must walk.
  - `CLAUDE.md`: add `modules/intake`, `modules/follow-up`, `shared/intake.ts`, `components/intake/`, the
    `FollowUps` page, `api/{intake,follow-ups}.ts`, the migration name, and the model and enum counts.
- [X] T031 Finish per CLAUDE.md:
  - commit;
  - `git merge --no-ff` into `master`;
  - push `master` and `020-front-desk-intake`.

  **Only as the last step of an owner-started `/speckit-implement`.** In the multi-worktree build of 2026-10-01
  the controller session does the merge and the push; a worker stops after T030 and reports.

  Merged on 2026-10-01 on the owner's instruction, with T029 (the owner's walk) still open. The worker's full
  suites were green after the last code commit. The controller re-ran the intake, follow-up, grants, matrix,
  architecture and audit suites (21 suites, 914 tests, green); its own full-suite run was stopped for low memory.

---

## Dependencies & Execution Order

- **Setup (T001)** → **Foundational (T002–T008)**: T002 before T003, T006 and T007; T004 before T005; T008 is
  independent.
- **US1 (T009–T015)** needs Foundational.
- **US2 (T016–T020)** needs US1's server service and the dialog (T013, T014).
- **US3 (T021–T025)** needs Foundational only. It is independent of US1 and US2.
- **US4 (T026)** needs T014.
- **Polish** comes after the stories.

## Parallel Example: Foundational

```text
T003 permissions + grant test | T004 shared rules + fixture | T008 client API + locales
then T005 (after T004) ; T006 and T007 (after T002)
```

## Implementation Strategy

1. **MVP = Foundational + US1 + US2**: the intake is recorded at the desk and seen in the visit.
2. **US3**: the follow-up list. It can be built in parallel with US1 and US2.
3. **US4**, then **Polish**: rehearsal, walk, docs and merge.
