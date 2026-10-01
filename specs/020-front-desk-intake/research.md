# Research: Front-Desk Intake (020)

These are the decisions behind [plan.md](./plan.md). The spec is [spec.md](./spec.md), clarified on 2026-10-01:
- the intake has nine values (respiratory rate, oxygen saturation and blood sugar were added);
- an appointment reader sees the intake only with *Record intake* or the right to read visits;
- follow-up rows more than 12 months overdue leave the default list (*Older* filter), never deleted;
- the receptionist may correct an intake from the appointment while the visit is in progress.

The source rules are MVP spec **v1.15** §9 (`VisitIntake`, rules 17–19), §19, §20 and §21 *Front-Desk Intake*
(commit `e5cd54a`).

## R1 — Schema and migration

- **Decision**: one migration, `<ts>_visit_intake`, created with `npm run prisma:migrate -- --name visit_intake`.
  - **Enum**: `GlucoseTiming` (fasting, random).
  - **Table**: `visit_intakes` (`VisitIntake`), as in [data-model.md](./data-model.md). It has `branch_id` and no
    `organization_id`, like the other clinical tables (scoped through branch and patient).
  - **Indexes (§19)**: unique `(appointment_id)`, unique `(encounter_id)`, `(patient_id, created_at)`, and a new
    index on `encounters (branch_id, follow_up_needed, follow_up_date)` for the follow-up list.
  - **Hand-written SQL appended to the migration**:
    - `CHECK (appointment_id IS NOT NULL OR encounter_id IS NOT NULL)`;
    - `CHECK (diastolic IS NULL OR systolic IS NULL OR diastolic < systolic)`;
    - `CHECK (glucose_timing IS NULL OR blood_glucose IS NOT NULL)`;
    - the permission data step (the 017 / 019 pattern, after a `-- DATA STEP` comment): insert
      `encounters:record_intake` and `follow_ups:read` into `permissions` and the system-role grants into
      `role_permissions`, both with `ON CONFLICT DO NOTHING`.
  - **`config/permissions.ts`**: the same two rows (data-model *Permissions*).
- **No soft delete**: there is no delete route. A row is replaced in place and never removed, so `deleted_at` would
  never be set.
- **Rationale**: constitution VI and VIII. The boot sync grants new pairs only to Owner (`createSystemRole` returns
  early for existing roles), so the other system roles need the once-only data step.
- **Alternatives**: columns on `appointments` and `encounters` (rejected: two copies of the same reading, and the
  receptionist's response would be an appointment update); a JSON column (rejected: no range CHECKs, harder for
  021's summary and later trends).

## R2 — One record, keyed by the appointment; nothing is written when the visit starts

- **Decision**: the intake of a visit is resolved at read time.
  - A visit **with** an appointment reads and writes the row whose `appointment_id` is that appointment. A save
    from the visit also stamps `encounter_id` with the visit.
  - A visit **without** an appointment reads and writes the row whose `encounter_id` is the visit.
  - An appointment reads and writes the row whose `appointment_id` is the appointment.
- **Rationale**:
  - `createEncounter` (`encounter.service.ts:130-191`) is not transactional, and `runEncounterOpened` swallows hook
    errors. A copy or a link written at that moment could be lost silently, which breaks SC-002.
  - A correction from the appointment while the visit is in progress (clarification 4) reaches the visit with no
    sync step, because both read the same row.
  - A visit cancelled and started again from the same appointment shows the appointment's intake (§21 case 6); the
    next save from the new visit re-stamps `encounter_id`.
- **Alternatives**: copy on start through `onEncounterOpened` (rejected: silent loss, two rows to keep equal);
  link on start inside `createEncounter` (rejected: the encounter module would import the intake module, against
  the clinical-hooks seam).

## R3 — Modules, routes and guards

- **Decision**: two new modules.
  - `server/src/modules/intake/`: `intake.routes`, `intake.controller`, `intake.service`, `intake.repository`,
    `intake.validator`, `intake.constants`.
    - `appointmentIntakeRoutes` (`Router({ mergeParams: true })`) is mounted at
      `/api/v1/appointments/:appointmentId/intake`, **before** `/api/v1/appointments`.
    - `encounterIntakeRoutes` is mounted at `/api/v1/encounters/:encounterId/intake`, before `/api/v1/encounters`.
    - Both mounts use the literal `app.use('...'` form, because `auth-matrix.test.ts` reads the prefixes from
      `app.ts` by regex.
  - `server/src/modules/follow-up/`: `follow-up.routes`, `follow-up.controller`, `follow-up.service`,
    `follow-up.repository`, `follow-up.validator`, `follow-up.sources`, mounted at `/api/v1/follow-ups`.
- **Guards** (contracts/endpoints.md has the table):
  - `GET  /appointments/:id/intake`: `requireAnyPermission(['encounters','record_intake'], ['encounters','read'])`,
    then `requirePermission('appointments','read')`. The appointment guard is last so that `req.permission` carries
    the appointment scope the controller needs.
  - `PUT  /appointments/:id/intake`: `requirePermissions(['appointments','read'], ['encounters','record_intake'])`
    (`req.permission` is the first pair's grant).
  - `GET  /encounters/:id/intake`: `requirePermission('encounters','read')`.
  - `PUT  /encounters/:id/intake`: `requirePermissions(['encounters','read'], ['encounters','record_intake'])`.
    The Receptionist has no `encounters:read`, so this route refuses them (FR-008).
  - `GET  /follow-ups`: `requirePermission('follow_ups','read')`.
- **Loading the parent**: the intake service loads the appointment through `appointmentService.getAppointment(id,
  actor, scope)` and the visit through `encounterService.getEncounter(id, actor, scope, widen)`. Their own-scope
  and organisation checks (404 for foreign or out-of-scope records) are reused unchanged.
- **Rationale**: the receptionist needs a route that never touches an encounter id. A sub-resource of each parent
  keeps the response to intake fields only.
- **Alternatives**: embed the intake in the appointment and encounter responses (rejected: the day list of
  appointments is cached for 60 s for all users, so an embedded intake would leak to readers without the right,
  and the encounter module would import the intake module).

## R4 — Scopes

- **Decision**:
  - **Doctor** (`record_intake` own, `appointments:read` own, `encounters:read` own): own appointments and visits
    only. A foreign id answers 404, as today.
  - **Assistant** (`record_intake` all, `encounters:read` own, `appointments:read` own): the intake of in-progress
    visits of their branch. The intake controller builds `widen` like `findingAccessOf`
    (`encounter.controller.ts:21-31`): `read === 'own' && grant('record_intake') === 'all'`.
  - **Receptionist** (`record_intake` all, `appointments:read` all, no `encounters:read`): appointments only.
  - **Owner / Admin**: everything in the organisation.
- **When a save is allowed** (`intake.constants`):
  - on an appointment: status `scheduled`, `confirmed` or `checked_in` **and** `date` = the branch's today
    (`nowInZone(branch.timezone).date`), or status `in_progress`. Anything else answers 409
    `errors.intake_not_editable`.
  - in a visit: status `in_progress`; otherwise 409 `errors.intake_not_editable`.
  - the patient must be `active`; otherwise 409 `errors.patient_inactive` (existing key).
- **Rationale**: MVP §9 rule 18. The same widening as 017 keeps one mental model for the assistant.

## R5 — Validation, ranges and the body-mass index

- **Decision**: `server/src/shared/intake.ts` holds the rules as data and pure functions:
  - `INTAKE_FIELDS`: for each numeric field its `min`, `max` and `decimals` (data-model *Ranges*);
  - `bmi(weight, height)`: `weight / (height / 100)²`, rounded to one decimal, `null` unless both are present;
  - `isEmptyIntake(values)`: true when no value and no note is present.
  - The client mirror is `client/src/components/intake/intake.ts`. Both sides are tested against one fixture,
    `server/tests/fixtures/intake-reference.json`, copied to `client/src/test/fixtures/` (the 019 pattern).
- **Validator** (`intake.validator.ts`): each field is optional and nullable; a present value must be a number in
  range with at most the allowed decimals. Errors use the field-level envelope:
  - `validation.out_of_range` with `{ min, max }` (new key, both locales);
  - `validation.diastolic_below_systolic` on `diastolic`;
  - `errors.intake_empty` (400) when nothing is left to save.
- **Save semantics**: the body is the whole intake. An omitted field or `null` clears the value (FR-005 "replace").
  `glucose_timing` defaults to `random` when `blood_glucose` is present and is cleared when it is not.
- **Rationale**: SC-005 needs the field and its range in the message. One table of ranges drives the server
  validator, the client's inline checks and the hint text, so they cannot drift.

## R6 — Audit

- **Decision**: the intake service records its own audit entries with `auditService.record` (the perio tooth-save
  pattern, `perio.service.ts:286-295`), entity type `visit_intake`:
  - `create` on the first save, with the values;
  - `update` on a later save, with a per-field before/after diff (no entry when nothing changed);
  - `read` when an intake is returned through the **appointment** route.
- **Registry** (`audit.registry.ts`, `audit.constants.ts`):
  - a new optional field `selfAudited?: string[]` on `AuditedResource`. `resolveRoute` returns `null` for a
    non-GET request on `/<route>/:id/<sub>` when `sub` is listed. Without it the generic rule would record
    `PUT /appointments/:id/intake` as an update of the appointment with an empty diff.
  - `appointments` and `encounters` get `selfAudited: ['intake']`; `encounters` also gets `readSubs: ['intake']`, so
    reading the intake in a visit is recorded as a sensitive read of that visit.
  - `ENTITY_TYPES` gains `'visit_intake'`.
- **Rationale**: constitution VII. FR-005 needs the old and new values, which only the service knows.

## R7 — The follow-up list

- **Decision**: `GET /api/v1/follow-ups` builds its rows in the service from **sources**.
  - `follow-up.sources.ts` exports `registerFollowUpSource({ kind, load(query, actor, scope) })` and the row type.
    The module registers one source, `follow_up`. 021 adds `recall` rows through the same registry (021 research
    R2), with no change to this module.
  - The service runs the sources, merges the rows, applies `not_booked`, sorts (date ascending, rows without a date
    last, then patient name) and paginates in memory.
- **The `follow_up` source** (`follow-up.repository.ts`, three Prisma queries):
  1. Candidates: visits with `follow_up_needed = true`, `status = completed`, an active patient, in the actor's
     reach (organisation; `provider_id = actor.id` for own scope; optional `provider_id` filter). Unless
     `older = true`, the follow-up date (or, without one, the visit date) is within the last 12 months.
  2. Done check: completed visits of the same `(patient_id, provider_id)` pairs with a later `start_time`. A
     candidate that has one is dropped.
  3. Booking: `scheduled` or `confirmed` appointments of the same pairs dated today or later; the earliest per
     pair is the row's booking.
- **Completed visits only**: an in-progress visit's follow-up is still being edited and is saved with *Complete
  visit*; the spec's scenarios list completed visits.
- **Volume**: one clinic produces at most a few thousand candidates in 12 months, so in-memory merging is cheap,
  and it is what makes a second source possible. The new index keeps query 1 off a full scan.
- **Alternatives**: one raw SQL query with `NOT EXISTS` and `LATERAL` (rejected: no room for 021's recall rows); a
  stored follow-up table (rejected: the spec says the row is derived, never stored).

## R8 — Client: intake

- **Decision**: `client/src/components/intake/`:
  - `intake.ts`: the mirror of `shared/intake.ts`, `canReadOnAppointment(can)`, `canRecordOnAppointment(can,
    appointment, today)`, `canRecordInVisit(can, encounter)` and `summaryLine(intake, t)`;
  - `IntakeDialog.tsx`: the form (contracts/ui.md §1);
  - `IntakeValues.tsx`: the read-only values with units and the body-mass index;
  - `AppointmentIntakeSection.tsx`: the block inside `AppointmentDialog`;
  - `EncounterIntakeCard.tsx`: the card inside the visit's *Complaint* step.
  - `client/src/api/intake.ts`: `getForAppointment`, `saveForAppointment`, `getForEncounter`, `saveForEncounter`.
- **Numbers**: fields are kit `Input` controls with `inputMode="decimal"`. Arabic-Indic digits and the Arabic
  decimal separator are folded to ASCII before parsing. Values are shown with `Intl.NumberFormat` in the interface
  language, and the unit comes from the locale file.
- **Step marks and warnings**: `visitSteps.ts` and `summaryWarnings.ts` are not changed (FR-011). The summary gains
  one row built with the existing `row('complaint', …)` helper.
- **No new kit component and no new dependency.**

## R9 — Client: follow-ups page

- **Decision**: `client/src/pages/FollowUps.tsx`, route `/follow-ups` behind `RequirePermission
  permission="follow_ups:read"`, and a nav entry `nav.follow_ups` with `permissions: ['follow_ups:read']` next to
  *Waitlist*.
- **Booking**: *Book follow-up* reuses the hand-off the visit already uses (`Encounter.tsx:328-340`):
  `navigate('/appointments', { state: { bookPatient, date, providerId, type: 'follow_up' } })`. The date is the
  follow-up date, or today when that date has passed or is missing (§21 case 14). The row's patient object carries
  the fields the booking dialog reads (id, number, names, phone).
- **Rationale**: SC-003 (3 clicks: *Book follow-up*, a slot, *Book*). No second booking dialog to maintain.

## R10 — Tests

- **Server** (Jest + Supertest, `server/tests/intake/` and `server/tests/follow-ups/`):
  - `rules.test.ts`: ranges, decimals, `bmi`, `isEmptyIntake` against the fixture;
  - `appointment-intake.test.ts`: record, replace, the day and status rules, inactive patient, own scope, the
    reader without the right, the response carries intake fields only;
  - `encounter-intake.test.ts`: same row as the appointment's, visit without appointment, assistant widening,
    receptionist refused, completed visit read-only, restart after cancel;
  - `audit.test.ts`: create, update diff, no entry for an unchanged save, read through the appointment, no
    appointment-update entry;
  - `follow-ups/list.test.ts`: rows and fields, booked, done, inactive patient, own scope, order, overdue, no date,
    `not_booked`, `older`, pagination, no clinical field in the response;
  - `follow-ups/sources.test.ts`: a second registered source is merged and sorted;
  - `migrations/visit-intake-grants.test.ts`: the data step (the 019 test pattern);
  - `auth-matrix.test.ts` `CONTRACT` and `rbac/matrix.test.ts` `ROUTES`: the five routes.
- **Client** (Vitest + RTL): `intake.test.ts` (mirror parity), `IntakeDialog.test.tsx`,
  `AppointmentIntakeSection.test.tsx`, `EncounterIntakeCard.test.tsx`, additions to `Encounter.test.tsx` and
  `VisitSummaryCard.test.tsx`, `FollowUps.test.tsx`, and the navigation test.

## R11 — Names later features rely on

021 reads the intake and adds recall rows (021 research R2). These names are the contract:

| Name | Where |
|---|---|
| `VisitIntake` / `visit_intakes` | Prisma model and table |
| `encounters:record_intake`, `follow_ups:read` | permissions |
| `intakeService.forAppointment(id)`, `intakeService.forEncounter(encounter)`, `intakeService.latestForPatient(patientId)` | `server/src/modules/intake/intake.service.ts` (no access check; callers check) |
| `registerFollowUpSource`, `FollowUpRow`, `FollowUpSource` | `server/src/modules/follow-up/follow-up.sources.ts` |
| `GET/PUT /appointments/:id/intake`, `GET/PUT /encounters/:id/intake`, `GET /follow-ups` | routes |
| `intakeApi`, `IntakeDialog`, `IntakeValues`, `summaryLine` | client |
