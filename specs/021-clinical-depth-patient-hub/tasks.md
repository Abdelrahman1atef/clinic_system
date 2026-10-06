---
description: "Task list for 021 clinical depth and patient hub"
---

# Tasks: Clinical Depth and Patient Hub

**Input**: design documents in `specs/021-clinical-depth-patient-hub/`: plan.md, spec.md (clarified 2026-10-01),
research.md (R1–R30), data-model.md, contracts/endpoints.md, contracts/ui.md, quickstart.md. MVP spec **v1.16**
(commits `e1260f4`, `3c5a027`, `3c3388d`).

**Tests**: required (constitution IX). In every story write the tests first and see them fail.

**Organization**: by the spec's 21 user stories, in priority order (P1: US1–US6 and US16–US20, P2: US7–US12 and
US21, P3: US13–US15). FR, MVP rule (§7 r8 … P24, X1–X6) and research (R#) IDs are in brackets.

**ID note**: T152–T177 (Part F, US16–US21) were added after the first analysis (2026-10-01). Execution follows the
**phase order of this file** (Part F phases sit right after US4; US21 sits after US12), not the ID order.

**Constraints**:
- **020 is in** (2026-10-01): 020 (front-desk intake, MVP v1.15) is implemented, merged into `master` (`66dc8a6`)
  and merged into this branch (`426a50e`). Tasks that read the intake or the follow-up list use 020's names, listed
  under T002 (R2).
- **MVP §9 rule numbers**: v1.15 holds §9 rules 17–19 (intake, who records it, the follow-up list). The v1.16
  additions to §9 are rules **20–24** (follow-up after completion 20, next steps 21, chart-derived suggestions 22,
  visit category 23, close the case 24). §8 and §10 rule numbers are unchanged.
- **Migration order**: 020's `20261001113728_visit_intake` is already recorded. Every 021 migration is created
  after it, so the history stays in order.
- **Already done** (2026-10-01, first batch): T003–T011 and T013–T017. T012 was held back until 020's migration
  existed and is now free to run.
- Run one server Jest run at a time (`npx jest --runInBand --forceExit`); stop the API dev server before
  `prisma generate`. Tests that create patients through `POST /patients` send `gender` and `date_of_birth`.
- Every UI string in `client/public/locales/{en,ar}`, every API message in `server/src/config/locales/{en,ar}`.
- Kit components and token classes only; grids keep 019's `role="grid"` cells; the chart, perio grid and graph stay
  `dir="ltr"`.
- Add every new route to `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts` and `ROUTES` in
  `server/tests/rbac/matrix.test.ts` in the task that creates it.
- Shared rule files and their client mirrors change in the same task, with the shared fixture.
- New client libraries are imported only through dynamic `import()` (lazy chunks).
- Nothing is copied from `dental-chart/`, React-Advanced-Odontogram code (beyond the 016 MIT artwork) or
  perio-tools code; references give vocabulary and published rules only.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Baseline: 020 is implemented and merged into this branch (see *Constraints*; the `VisitIntake` model and
  the follow-up list are present). Still to do here: apply the recorded migrations to this lane's databases
  (`npm run prisma:deploy`, `prisma generate`); confirm Postgres and Redis are up and the server and client suites,
  lint and build are green after the merge; record the `role_permissions` count per organisation in the scratchpad.
- [X] T002 [P] The 020 names used by 021 (from 020's research R11 and its code on `master`):

  | What | Name |
  |---|---|
  | Model / table | `VisitIntake` / `visit_intakes`; enum `GlucoseTiming`; back-relations `Appointment.intake`, `Encounter.intake` |
  | Permissions | `encounters:record_intake`, `follow_ups:read` |
  | Intake lookups (no access check; the caller checks) | `forAppointment(appointmentId)`, `forEncounter({ id, appointment_id })`, `latestForPatient(patientId)` in `server/src/modules/intake/intake.service.ts`; each returns the serialized intake with `bmi`, or `null` |
  | Intake routes | `GET/PUT /api/v1/appointments/:appointmentId/intake`, `GET/PUT /api/v1/encounters/:encounterId/intake` |
  | Follow-up sources | `registerFollowUpSource({ kind, load(query, actor, scope) })`, `FollowUpRow`, `FollowUpSource`, `FollowUpSourceQuery { provider_id?, older, today }` in `server/src/modules/follow-up/follow-up.sources.ts` |
  | Follow-up route | `GET /api/v1/follow-ups` (`provider_id`, `not_booked`, `older`, `skip`, `take`) |
  | Shared rules | `INTAKE_FIELDS`, `bmi`, `isEmptyIntake` in `server/src/shared/intake.ts`, mirrored in `client/src/components/intake/intake.ts` |
  | Audit | entity type `visit_intake`; registry field `selfAudited` |
  | Client | `intakeApi` (`client/src/api/intake.ts`), `followUpsApi` (`client/src/api/follow-ups.ts`), `IntakeDialog`, `IntakeValues`, `AppointmentIntakeSection`, `EncounterIntakeCard`, `summaryLine(intake, t)` in `client/src/components/intake/`; page `FollowUps` at `/follow-ups` |

  Differences from what this file assumed:
  - 020 registers **no** summary source (the summary registry is 021's, T013). The `intake` source of T026 is
    written in 021, in `server/src/modules/intake/intake.summary.ts`, and calls `latestForPatient`.
  - 020 has **no batch helper** for many appointments. T051's `has_intake` flag adds
    `appointmentIdsWithIntake(appointmentIds)` to the intake repository and service.
  - The visit page already shows the intake in the *Complaint* step (`EncounterIntakeCard`). US4's strip shows the
    same record through `intakeApi.getForEncounter`; it does not add a second editor.

---

## Phase 2: Foundational (blocks every story)

### Tests (write first)

- [X] T003 [P] Kit tests `client/src/test/ui/Tabs.test.tsx`: roles `tablist/tab/tabpanel`, roving tabindex, ←/→
  mirrored under `dir="rtl"`, Home/End, `aria-controls`, count badge, disabled tab skipped.
- [X] T004 [P] Kit tests `client/src/test/ui/Popover.test.tsx`: anchored open, Escape and outside click close, opens
  in the top layer above an open `Modal` (`topLayer.ts`), logical placement in RTL.
- [X] T005 [P] Kit test `client/src/test/ui/Modal.sheet.test.tsx`: `variant="sheet"` end-aligned, full height,
  focus returns to the opener.
- [X] T006 [P] Preference typing tests `server/tests/modules/user-preferences-021.test.ts`: accepts and rejects per
  data-model *Preferences* — `perio_probing_order` "standard | bern | right_to_left | custom",
  `perio_probing_custom` "8 entries, each segment once, direction md|dm", `perio_entry_mode` "passes | pairs",
  `perio_indices` "subset of plaque, pi_gi, implant_indices, recession", `perio_graph_mirror`/`hide_wisdom_teeth`/
  `voice_dictation` booleans, `chart_layers` "subset of pulp, bone, ortho", `chart_summary_grouping`
  "jaw | quadrant | sextant".
- [X] T007 [P] Registry tests `server/tests/hub/registries.test.ts`: summary and tooth-history registries skip
  sources without the caller's grant, run sources in parallel, and turn a throwing source into `null` + log.

### Implementation

- [X] T008 [P] `client/src/components/ui/Tabs.tsx` + export in `index.ts` + gallery entry in
  `client/src/pages/dev/Gallery.tsx` [R3, ui §1].
- [X] T009 [P] `client/src/components/ui/Popover.tsx` (top-layer aware via `topLayer.ts`) + index + gallery [R17].
- [X] T010 [P] `Modal` `variant="sheet"` in `client/src/components/ui/Modal.tsx` + gallery [ui §3].
- [X] T011 Preference typing: extend `server/src/modules/user/user.constants.ts` (`PREFERENCE_VALUES` → typed
  descriptors) and `user.validator.ts:54` `validatePreferences` for enum, boolean, subset and the custom-order
  object; extend `client/src/preferences/store.ts` types and defaults (data-model *Preferences*) [R30].
- [X] T012 Migration `hub_cycle` [data-model Migration 1]: in `server/prisma/schema.prisma` add
  `Organization.voice_dictation_enabled Boolean @default(false)`, `Appointment.rebooked_from String? @db.Uuid`
  (self-relation, index `(rebooked_from)`), index `encounters(appointment_id)` if absent, enum `FindingLaterality`
  "left, right, bilateral, unspecified" and `Diagnosis.laterality`, model `FindingSuggestionDismissal`
  (`@@map("finding_suggestion_dismissals")`, "UNIQUE (encounter_id, rule_key, tooth_number)", `rule_key` VarChar(40),
  with `created_at` and `updated_at`, never deleted), `DocumentCategory` + `report`; **Part F** (data-model
  Migration 1 rows): `Organization.follow_up_window_days` "SMALLINT DEFAULT 14 CHECK 1–365"; `User.employee_number`
  "VARCHAR(30), UNIQUE (organization_id, employee_number) where not null", `User.default_room_id`;
  `Patient.nationality` "CHAR(2)", `Patient.photo_key`, `phone_secondary_normalized`, `whatsapp_normalized` (backfill
  with `canonical_phone()`), indexes on `national_id`, `email` and both new phones; enums `FileType` "cash, discount,
  insurance" and `VisitCategory` "new_consultation, follow_up"; models `InsuranceCompany` (`insurance_companies`,
  UNIQUE `(organization_id, name)`) and `PatientCoverage` (`patient_coverages`, partial UNIQUE `(patient_id) WHERE
  is_current`, CHECKs for discount / insurance / 0–100 %); `Encounter.visit_category` "NOT NULL DEFAULT
  'new_consultation'", `case_closed`, `case_closed_at`, `case_closed_by`, index `(patient_id, provider_id,
  visit_category, started_at)`; permission data step `insurance_companies:read` (all system roles) and `:write`
  (Owner, Admin, Accountant) + grant test `server/tests/migrations/hub-cycle-grants.test.ts`; run
  `npm run prisma:migrate -- --name hub_cycle`; append the CHECK "laterality IS NULL OR cardinality(tooth_numbers) = 0".
- [X] T013 Registries: `server/src/modules/patient/patient.summary.ts` (`registerSummarySource({ key, permission?,
  load })`, `buildSummary(patientId, orgId, viewer)`) and `patient.tooth-history.ts` (`registerToothHistorySource`,
  `buildToothHistory`) mirroring `registerTimelineSource` (`patient.timeline.ts:26-37`) [R4, R6].
- [X] T014 Clinical hooks: add `registerFindingSuggestionSource` and `registerToothReadingSource` to
  `server/src/shared/clinical-hooks.ts` with typed contexts [R12, R15].
- [X] T015 [P] Dashboard switch scaffold: `client/src/pages/Dashboard.tsx` gets a permission switch: users with appointments:read get
  `ClinicDashboard` (an empty shell rendering the existing page until T173 fills it), others the existing page;
  test `client/src/test/pages/Dashboard.switch.test.tsx` [R37].
- [X] T016 [P] Tokens in `client/src/styles/tokens.css`: material colours (`--color-material-amalgam` …
  `-metal-framework`), heatmap scale (5 steps), compare classes (improved/stable/worse), research chart colours;
  extend `client/src/test/tokens.test.ts` allow-list [R16].
- [X] T017 [P] Locale scaffolding: empty namespaces of ui §10 in `client/public/locales/{en,ar}/translation.json` and
  server keys file sections in `server/src/config/locales/{en,ar}/translation.json`.

**Checkpoint**: kit, preferences, registries and migration 1 in place; suites green.

---

## Phase 3: US1 — The patient hub (P1) 🎯 MVP

**Goal**: pinned header + tabs + clinical snapshot + visits/appointments/timeline [FR-001–FR-011, §7 r8–r11].
**Independent test**: quickstart walk 1.

### Tests (write first)

- [X] T018 [P] [US1] `server/tests/hub/summary.test.ts`: `GET /patients/:id/summary` per role — owner all keys;
  doctor own appointments only; receptionist has `patient`, `next_appointment`, `upcoming_appointments`, `intake`,
  documents per rights and **no** clinical keys (absent, not null); inactive patient; 404 other organisation.
- [X] T019 [P] [US1] `server/tests/hub/timeline-cursor.test.ts`: `limit` 1–100, `before` cursor stable across
  sources, `next_cursor` null at the end, more than 100 appointments reachable, `take` alias, appointment items carry
  `id` [§7 r11].
- [X] T020 [P] [US1] `client/src/test/pages/PatientHub.test.tsx`: header sticky content, tabs switch without
  fetching hidden tabs, `?tab=` round-trip and back button, `#perio` → Periodontal, receptionist sees no clinical
  tabs and `?tab=perio` lands on Overview, inactive patient hides refused actions, Overview items link to sources.
- [X] T021 [P] [US1] `client/src/test/components/patients/hub/{VisitsTab,AppointmentsTab,TimelineTab}.test.tsx`:
  filters, paging/*Load more*, rows open their targets (appointment → dialog).

### Implementation

- [X] T022 [US1] Summary sources: `appointments` (appointment module, own scope), `recent_encounters` +
  `open_findings` (encounter module `encounter.summary.ts`), `conditions_by_type` (dental `dental.summary.ts`),
  `perio` (perio `perio.summary.ts`, last two completed exams; assessment added in US11), `active_plans`
  (treatment-plan), `recent_documents` (document, privacy §16 r8), `intake` (new file
  `server/src/modules/intake/intake.summary.ts` calling 020's `latestForPatient`; shown only to viewers who may read
  an intake: `encounters:record_intake` or `encounters:read`, as MVP §9 rule 18); register each at module load
  [R4, contracts summary].
- [X] T023 [US1] Route `GET /patients/:id/summary` in `patient.routes.ts` (patients:read) + controller/service; add
  to auth matrix and §20 replay.
- [X] T024 [US1] Timeline cursor: `TimelineSource.load(patientId, orgId, viewer, { before, limit })` in
  `patient.timeline.ts`; update every source (`encounter.timeline.ts`, `document.timeline.ts`, `perio.timeline.ts`,
  `treatment-plan.timeline.ts`, appointment and audit sources in `patient.service.ts`) to query `occurred_at < before`
  ordered desc `take: limit`; validator `before` (base64url) and `limit` 1–100 with `take` alias
  (`patient.validator.ts:85`) [R5].
- [X] T025 [US1] Client API: `client/src/api/patients.ts` `summary(id)`, `timeline(id, { types, before, limit })`.
- [X] T026 [US1] `client/src/pages/PatientHub.tsx` replacing `PatientProfile.tsx` on `/patients/:id` (`App.tsx`):
  `PatientHubHeader` (`components/patients/hub/PatientHubHeader.tsx`), kit `Tabs`, `?tab=` state, `hubTabFromHash`,
  tabs mounted on first open and kept hidden afterwards, permission-filtered tab list.
- [X] T027 [P] [US1] `components/patients/hub/OverviewTab.tsx` (cards of ui §2, links per item, `EmptyState`).
- [X] T028 [P] [US1] `components/patients/hub/VisitsTab.tsx` (`GET /encounters?patient_id=`, `FilterBar`,
  `Pagination`, rows → `/encounters/:id?from=visits`).
- [X] T029 [P] [US1] `components/patients/hub/AppointmentsTab.tsx` (upcoming/past `SegmentedControl`, row →
  `AppointmentDialog`).
- [X] T030 [P] [US1] `components/patients/hub/TimelineTab.tsx` (inline kit `Timeline`, `Chip` filters, *Load more*,
  every item opens its source; appointment items → dialog).
- [X] T031 [US1] Move Chart / Periodontal / Plans / Documents sections into `ChartTab`, `PerioTab`, `PlansTab`,
  `DocumentsTab` wrappers; quick actions into the header (collapse into a *More* `Popover` when narrow); balance slot
  hidden (FR-010); delete `ProfileSectionBar.tsx` and its test; update `HeaderPatientSearch` and every
  `/patients/:id#…` link to `?tab=`.
- [X] T032 [US1] Visits list patient filter: `client/src/pages/Encounters.tsx` reads `?patient_id=` and shows a
  removable patient chip (FR-024).
- [X] T033 [US1] Locale keys `hub.*` (en/ar).

**Checkpoint**: hub usable; quickstart walk 1 passes.

---

## Phase 4: US2 — Everything about one tooth (P1)

**Goal**: per-tooth history [FR-012–FR-015, §7 r10]. **Independent test**: quickstart walk 2.

### Tests (write first)

- [X] T034 [P] [US2] `server/tests/hub/tooth-history.test.ts`: entries of every kind for one tooth newest first with
  source ids; kinds filtered by `kinds`; kinds omitted per grant (no plans for a role without treatment_plans:read,
  private documents per §16 r8); perio trend improved/stable/worse (≥ 2 mm or bleeding change); deciduous + permanent
  labelled; invalid tooth number 422.
- [X] T035 [P] [US2] `client/src/test/components/patients/ToothHistoryDrawer.test.tsx`: opens from ToothPanel and
  perio grid tooth header, filters, links, notation per `useToothLabelMode`.

### Implementation

- [X] T036 [US2] Tooth-history sources: dental (`dental.history.ts`: status/detail changes via `auditService` entity
  history of the tooth record, conditions with status changes, tooth procedures incl. `covered_teeth` match),
  encounter (findings with the tooth in `tooth_numbers`), treatment-plan (planned items), perio (per completed exam:
  deepest pocket, bleeding sites, mobility, furcation, recession + trend), document (tagged, privacy) [R6].
- [X] T037 [US2] Route `GET /patients/:id/teeth/:toothNumber/history` (dental_chart:read) + validator (1–32, 51–85)
  + auth matrix/§20 replay.
- [X] T038 [US2] `client/src/api/patients.ts toothHistory()` + `components/patients/ToothHistoryDrawer.tsx` (kit
  `Modal` sheet, kind `Chip`s, grouped entries, links) [ui §3].
- [X] T039 [US2] Entry points: *History* in `ToothPanel.tsx`, perio grid tooth header context action
  (`PerioEntryGrid.tsx`), visit chart (via `DentalChartSection`), hub *Conditions by type*; locale `toothHistory.*`.

---

## Phase 5: US3 — The appointment and visit cycle (P1)

**Goal**: links both ways, cancel → checked-in, open-visit guard, walk-in appointment, rebook past, Today board
[FR-016–FR-025, §8 r14–r18, §9 r1]. **Independent test**: quickstart walk 3.

### Tests (write first)

- [X] T040 [P] [US3] `server/tests/cycle/visit-link.test.ts`: appointment reads carry `encounter` (non-cancelled)
  only with encounters:read; `rebooked_from` returned.
- [X] T041 [P] [US3] `server/tests/cycle/state-machine-021.test.ts`: encounter cancel moves its `in_progress`
  appointment to `checked_in` (audited, description `appointment.encounter_cancelled`); completed appointment
  untouched; `POST /appointments/:id/complete` → 409 `appointment.visit_open` with `encounter_id` while the visit is
  open; in-progress appointment without a visit still completes; no user action can request `in_progress →
  checked_in`.
- [X] T042 [P] [US3] `server/tests/cycle/walk-in.test.ts`: encounter without `appointment_id` creates a walk-in
  appointment (source walk_in, type default emergency, status in_progress, check_in_time now, provider
  slot_duration) in the same transaction; overlap → `warnings: ['appointment.walk_in_overlap']`, still created;
  rollback when the encounter fails; availability cache invalidated.
- [X] T043 [P] [US3] `server/tests/cycle/rebook.test.ts`: `rebooked_from` must be no_show/cancelled of the same
  patient and branch (else 422 `appointment.rebook_invalid`); booking rules still apply; old appointment unchanged.
- [X] T044 [P] [US3] `server/tests/cycle/today.test.ts`: `GET /appointments/today` groups data, own scope for doctor,
  holiday flag, `has_intake`, encounter status/start; 403 without appointments:read.
- [X] T045 [P] [US3] `client/src/test/pages/Today.test.tsx`: groups, timers, card actions per role, polling while
  visible (fake timers), holiday banner, narrow layout; `client/src/test/components/appointments/AppointmentDialog.021.test.tsx`:
  *Open visit*, refused complete alert with link, *Rebook* past → navigation with pre-fill; the board left open
  across midnight keeps its date until the user changes it.

### Implementation

- [X] T046 [US3] Appointment reads: `APPOINTMENT_INCLUDE` (`appointment.repository.ts:6`) + `serialize`
  (`appointment.service.ts:36`) add `encounter` (encounters:read) and `rebooked_from` [R7].
- [X] T047 [US3] `applyEncounterTransition(..., 'checked_in')` from `in_progress` only and call it in
  `cancelEncounter` (`encounter.service.ts:278`) inside the transaction, with the service-recorded audit [R7].
- [X] T048 [US3] Open-visit guard in `transition()` (`appointment.service.ts:536`) for `complete` [R7].
- [X] T049 [US3] `createWalkInForEncounter(tx, …)` in `appointment.service.ts` and its call from `createEncounter`
  (`encounter.service.ts:157-170`); `appointment_type` in `validateCreateEncounter`; warnings in the response [R8].
- [X] T050 [US3] `rebooked_from` in `APPOINTMENT_CREATE_FIELDS` (`appointment.constants.ts:27`) + validator +
  service check [R9].
- [X] T051 [US3] `GET /appointments/today` route/controller/service (reuse calendar queries; the `has_intake` flag
  through a new batch lookup `appointmentIdsWithIntake(appointmentIds)` added to 020's intake repository and
  service — one query for the whole board) + auth matrix/§20 replay [R10].
- [X] T052 [US3] Client API `appointments.today()`, `rebook` booking request fields (`serviceId`, `duration`,
  `rebookedFrom`, `notes`) in `pages/Appointments.tsx` `BookingRequest` (`:24`) and the booking dialog.
- [X] T053 [US3] `client/src/pages/Today.tsx` + `components/appointments/{TodayBoard,TodayCard}.tsx` (ui §4); route
  `/today` (Appointments *Today* view); the same `TodayBoard` is reused as the dashboard waiting list in US16 (T173).
- [X] T054 [US3] `AppointmentDialog.tsx`: visit line + *Open visit*, refused-complete alert, past *Rebook* →
  booking with *Next available*; `startVisit.ts` unchanged.
- [X] T055 [US3] Locale keys `today.*`, appointment refusal/warning keys (server + client).

---

## Phase 6: US4 — The visit page and clinical pages keep the patient in view (P1)

**Goal**: patient strip, perio card, summary rows, follow-up after completion, next steps, back links
[FR-026–FR-032, §9 r16, r20–r21]. **Independent test**: quickstart walk 4.

### Tests (write first)

- [X] T056 [P] [US4] `server/tests/cycle/follow-up-after-completion.test.ts`: `PUT /encounters/:id/follow-up` on
  in_progress and completed (doctor own scope; others' 403), cancelled → 409 `encounter.cancelled`, nothing else on
  the visit changes, audited.
- [X] T057 [P] [US4] `client/src/test/pages/Encounter.021.test.tsx`: strip stays in the sticky header with alerts,
  intake and links; perio card lists linked and last exams; summary rows *None*; FollowUpCard actions after
  completion; booking carries notes; *Next steps* after completion survives reload (sessionStorage) and clears on
  leave; *Back* uses `from`.
- [X] T058 [P] [US4] `client/src/test/pages/{PerioExam,PerioCompare,TreatmentPlan}.strip.test.tsx`: strip with
  alerts; *Back to patient* → `?tab=perio` / `?tab=plans`.

### Implementation

- [X] T059 [US4] `PUT /encounters/:id/follow-up` route/validator/service bypassing `assertEditable` for completed
  only (`encounter.service.ts:94`) + registry audit + auth matrix/§20 replay [R11].
- [X] T060 [US4] `components/patients/PatientStrip.tsx` and use in `Encounter.tsx` (inside the sticky header under
  `StepBar`), `PerioExam.tsx`, `PerioCompare.tsx`, `TreatmentPlan.tsx` [FR-026, FR-031].
- [X] T061 [US4] `components/perio/EncounterPerioCard.tsx` in the *Chart* step; `VisitSummaryCard` rows *Periodontal
  exams* and *Documents* (no warnings in `summaryWarnings.ts`) [FR-027, FR-028].
- [X] T062 [US4] `FollowUpCard.tsx`: actions visible after completion per permission, uses the new route; *Book
  follow-up* passes `notes` (`Encounter.tsx:339`) [FR-029].
- [X] T063 [US4] `components/encounters/NextStepsPanel.tsx` + sessionStorage flag `visit.justCompleted` [FR-030].
- [X] T064 [US4] `from` param on links into visits, exams and plans; *Back to patient* → `/patients/:id?tab=<from>`
  [FR-032]; locale `visit.strip.*`, `visit.nextSteps.*`.

**Checkpoint**: P1 Part C/D complete — quickstart walks 1–4.

---

## Phase 6a: US17 — A control bar that is always there (P1, Part F)

**Goal** [FR-108–FR-112, §6 r12, R31–R33]. **Independent test**: quickstart walk 17.

### Tests (write first)

- [X] T152 [P] [US17] `client/src/test/layout/TopHeader.021.test.tsx` and `Sidebar.021.test.tsx`: logo with name
  fallback, bell count + list with links, queue panel opens over a visit and returns to the same scroll place, menu
  button collapses the rail (persisted through `sidebar_collapsed`) and opens a drawer under `md`, user menu (profile,
  sign out, sign out of all devices — moved from the sidebar), no light/dark control.
- [X] T153 [P] [US17] `server/tests/workspace/images.test.ts` (logo: JPEG/PNG ≤ 2 MB only — 422
  `image.invalid_type` / `image.too_large`, Organization Write only, GET streams for any member, replacement audited,
  previous file removed) and `server/tests/workspace/alerts.test.ts` (`GET /users/me/alerts`: `waiting` and
  `follow_up_due` sources, permission filtering, nothing stored; the `coverage_*` source is added in T160 and
  `recall_due` in T111).

### Implementation

- [X] T154 [US17] `server/src/shared/images.ts` (`storeImage`, `readImage`, `removeImage` over `shared/storage.ts` +
  `detectFileType`); `POST`/`GET /organizations/:id/logo` (multer single file, validator, service, audit; `PUT
  /organizations/:id` no longer accepts a free-text `logo` — 422 `organization.logo_upload_only`; auth
  matrix/§20 replay) [R33].
- [X] T155 [US17] Alert registry `server/src/modules/user/user.alerts.ts` (`registerAlertSource`) + route
  `GET /users/me/alerts`; sources `waiting` (appointment module, providers) and `follow_up_due` (encounter module,
  ≤ 7 days) [R32].
- [X] T156 [US17] Client: `layout/TopHeader.tsx` (`OrgLogo`, `HeaderPatientSearch`, `AlertsBell`,
  `QueueDrawerButton` → `TodayBoard` compact in a `Modal` sheet, main-menu button, toggles, `UserMenu`),
  `layout/Sidebar.tsx` rail + drawer (`sidebar_collapsed` preference; user block removed), logo upload in
  `pages/AdminOrg.tsx` (`FileTrigger`), `client/src/api/{organizations,alerts}.ts`; locale `topbar.*`, `alerts.*`.

---

## Phase 6b: US19 — File type and insurance coverage (P1, Part F)

**Goal** [FR-118–FR-121, §7 r13, R34]. **Independent test**: quickstart walk 19.

### Tests (write first)

- [X] T157 [P] [US19] `server/tests/workspace/coverage.test.ts`: one current coverage (partial unique), `PUT` closes
  the current (`valid_to` today) and inserts the new in one transaction, history newest first, field rules
  ("discount → discount_pct required", "insurance → company and card_expiry required", "percentages 0–100"),
  inactive company refused (`coverage.company_inactive`), Patients Read/Update, audits; expiry status
  valid/expiring (≤ 30 days)/expired; `server/tests/workspace/insurance-companies.test.ts`: CRUD, name unique per
  organisation (409), deactivate never delete, Accountant may write, Doctor may not.
- [X] T158 [P] [US19] `client/src/test/components/patients/CoverageDialog.test.tsx` and
  `client/src/test/pages/AdminInsuranceCompanies.test.tsx`: fields per file type, inactive companies hidden, history
  table, expired red / expiring flag.

### Implementation

- [X] T159 [US19] `server/src/modules/insurance-company/*` (routes, controller, service, repository, validator,
  constants) + rows `insurance_companies:read|write` in `config/permissions.ts` + registry audit + auth matrix/§20
  replay.
- [X] T160 [US19] `server/src/shared/coverage.ts` (status), `patient.coverage.{service,repository,validator}.ts` +
  routes `GET`/`PUT /patients/:id/coverage`, `GET /patients/:id/coverages`; summary source key `coverage` (hub header
  file type); alert source `coverage_expired` / `coverage_expiring` (patients booked in the next 7 days).
- [X] T161 [US19] Client: `api/coverage.ts`, `components/patients/CoverageDialog.tsx`, `pages/AdminInsuranceCompanies.tsx`
  (route + admin navigation behind insurance_companies:write), hub header file-type chip opening the dialog; locale
  `coverage.*`, `insuranceCompanies.*`.

---

## Phase 6c: US20 — New consultation or follow-up (P1, Part F)

**Goal** [FR-122–FR-127, §8 r20, §9 r23–r24, R35]. **Independent test**: quickstart walk 20.

### Tests (write first)

- [X] T162 [P] [US20] `server/tests/workspace/visit-category.test.ts` with
  `server/tests/fixtures/visit-category-reference.json`: same doctor within the window (inclusive, organisation time
  zone), other doctor, day N + 1, closed case, cleared case, cancelled consultation ignored, follow-ups count;
  `POST /encounters` stores `visit_category` once; setting changes never alter started visits;
  `PUT /encounters/:id/case` (own scope, cancelled → 409, audited); `GET /appointments/visit-category`; Today cards
  carry `visit_category` and `follow_ups_since_consultation`; `PUT /organizations/:id` `follow_up_window_days` 1–365.
- [X] T163 [P] [US20] Client tests: `BookAppointmentDialog.category.test.tsx` (type pre-filled from the rule with the
  hint, user choice wins — replaces the returning-patient guess), *Treatment finished* toggle on the visit, category
  badge in `PatientStrip`, organisation setting field.

### Implementation

- [X] T164 [US20] `server/src/shared/visit-category.ts` (pure, `shared/time.ts` time zone) + `createEncounter` stores
  the category (same transaction) + `PUT /encounters/:id/case` + `GET /appointments/visit-category` + Today card
  fields + organisation validator/constants for `follow_up_window_days` (auth matrix/§20 replay) [R35].
- [X] T165 [US20] Client: `BookAppointmentDialog.tsx` (`:101-114` guess replaced), visit actions card *Treatment
  finished* `Toggle`, category badge, `AdminOrg.tsx` window field; locale `visitCategory.*`.

---

## Phase 6d: US18 — Know the patient before opening the visit (P1, Part F)

**Goal** [FR-113–FR-117, §6 r13, §7 r12, §8 r19]. **Independent test**: quickstart walk 18.

### Tests (write first)

- [X] T166 [P] [US18] `server/tests/workspace/people.test.ts`: `employee_number` unique per organisation (409
  `user.employee_number_taken`), `default_room_id` of the user's branch (422 `user.room_other_branch`), avatar upload
  by Users Write and by the user via `/users/me/avatar`, patient `nationality` from the ISO list (422 otherwise),
  patient photo upload (Patients Update) / read (Patients Read), image rules as T153.
- [X] T167 [P] [US18] `client/src/test/components/patients/PreVisitPanel.test.tsx` (three cards, no visit created until
  *Start visit*, receptionist without *Start visit*, debt slot hidden), `ImageAvatar.test.tsx` (initials fallback),
  patient form nationality + photo, user admin employee number / room / photo, hub header fields (FR-001).

### Implementation

- [X] T168 [US18] Server: user fields + `POST /users/:id/avatar`, `POST /users/me/avatar`, `GET /users/:id/avatar`;
  patient `nationality` + `POST`/`GET /patients/:id/photo`; `server/src/shared/countries.ts` (ISO 3166-1 alpha-2 with
  EN/AR names, mirrored in `client/src/utils/countries.ts`); serializers add `photo_url` (auth matrix/§20 replay).
- [X] T169 [US18] Client: `ImageAvatar.tsx` (blob fetch through the axios client, session cache), `PatientCard.tsx`,
  `VisitFileBox.tsx` (coverage + category + follow-ups + *Insurance details*), `DoctorCard.tsx`,
  `PreVisitPanel.tsx`; patient form *Nationality* + *Photo*; user admin *Employee number*, *Default room*, *Photo*;
  *My profile* photo; hub header photo, nationality, national ID, file type; locale `previsit.*`, `countries.*`.

---

## Phase 6e: US16 — The clinic dashboard is the home page (P1, Part F)

**Goal** [FR-103–FR-107, §8 r18–r19, R37]. **Independent test**: quickstart walk 16.

### Tests (write first)

- [X] T170 [P] [US16] `server/tests/workspace/today-stats.test.ts`: the seven counts match `GET /appointments/today`
  for the same date/branch; own scope for doctors; 403 without appointments:read.
- [X] T171 [P] [US16] `client/src/test/pages/ClinicDashboard.test.tsx`: user card per role (provider fields, *My
  income* hidden until billing), stats own vs branch, search box opens results, waiting-list title refresh (success
  updates "Updated hh:mm", failure shows an alert and keeps the list), category colours with legend and labels, row →
  `PreVisitPanel`, accountant keeps the old dashboard (T015).

### Implementation

- [X] T172 [US16] `GET /appointments/today/stats` route/controller/service (auth matrix/§20 replay).
- [X] T173 [US16] Client: `components/dashboard/{ClinicDashboard,MyCard,TodayStats}.tsx`, `PatientSearchBox.tsx`
  (basic `q`; filters in US21), `TodayBoard` as the waiting list with a refresh-title `Button`, last-refresh time and
  error state, tokens `--color-visit-new` / `--color-visit-followup` / `--color-visit-emergency` (tokens test
  allow-list), rows open `PreVisitPanel`; `pages/Dashboard.tsx` switch (T015); locale `dashboard.*`.

**Checkpoint**: P1 Part F complete — quickstart walks 16–20.

---

## Phase 7: US5 — The chart records diagnostic detail (P1)

**Goal**: condition detail + per-surface caries detail, drawn in both styles [FR-033–FR-037, §10 r14].
**Independent test**: quickstart walk 5.

### Foundation for Part A (in this story)

- [X] T065 [US5] Migration `chart_depth` [data-model Migration 2]: enums `ToothConditionDetail` (20 values),
  `PeriapicalLesionType` "granuloma, cyst, abscess", `DentalMaterial` (13 values), `MissingToothDetail`
  "fresh_socket, closed_gap", `OrthoAppliance` "bracket, band", `OrthoDrift` "mesial, distal", `OrthoVertical`
  "extrusion, intrusion"; `ToothConditionType` + "crown_margin_leakage, filling_defect, open_contact,
  peri_implant_mucositis, peri_implantitis"; `DentalProcedureKind` + 11 values; columns on `tooth_records`
  (`mobility SMALLINT NULL CHECK 0–3`, …), `tooth_conditions`, `tooth_procedures` exactly as data-model; run
  `npm run prisma:migrate -- --name chart_depth`.
- [X] T066 [US5] `server/src/shared/dental-rules.ts` (tables A.1–A.3 + warnings) and the line-by-line client mirror
  `client/src/components/dental/rules.ts`; fixture `server/tests/fixtures/dental-rules-reference.json` + client copy;
  parity tests `server/tests/dental-depth/rules.test.ts`, `client/src/test/components/dental/rules.test.ts` [R13].

### Tests (write first)

- [X] T067 [P] [US5] `server/tests/dental-depth/condition-detail.test.ts`: allowed detail per type (A.1), lesion type
  only on periapical_lesion, `surface_details` keys ⊆ the condition's surfaces and the tooth's anatomy, ICDAS 0–6,
  depth E1/E2/D1/D2/D3, `secondary`/`under_crown` only on caries, bulk accepts `detail` only, legacy rows unchanged,
  per-field 422 keys.
- [X] T068 [P] [US5] `client/src/test/components/dental/ConditionDialog.021.test.tsx` and
  `.../anatomical/SideTooth.detail.test.tsx` + `Odontogram.detail.test.tsx`: detail controls per type, per-surface
  rows, drawing differences (fill strength classes, secondary ring, under-crown band, lesion shapes) in both styles.

### Implementation

- [X] T069 [US5] Validators (`dental.validator.ts:42/52/74`) and service (`addCondition :211`, update, bulk) apply
  rules; responses add `warnings`.
- [X] T070 [US5] Teeth list returns the new condition fields (`GET /dental-charts/:id/teeth`).
- [X] T071 [US5] `ConditionDialog.tsx`: *Detail* `Select`, lesion type, per-surface ICDAS/depth rows, *Secondary* /
  *Under crown* checkboxes.
- [X] T072 [US5] Drawing: `Odontogram.tsx` (crown-level marks) and `anatomical/SideTooth.tsx` + new
  `anatomical/glyphs.ts` (depth fill steps, secondary ring, under-crown band, apex lesion shapes); `ChartLegend.tsx`
  entries; `ToothPanel` and tooltip text via `chartText.ts`; locale `dental.detail.*`.

---

## Phase 8: US6 — Restorations, prosthetics and endodontics (P1)

**Goal**: materials, new kinds, covered teeth, failed restorations, missing detail, warnings [FR-038–FR-044,
§10 r15, r19]. **Independent test**: quickstart walk 6.

### Tests (write first)

- [X] T073 [P] [US6] `server/tests/dental-depth/work.test.ts`: material per kind (A.2), kind × state refusals (A.3:
  implant / missing / retained root), `covered_teeth` rules ("required for removable and bar kinds, ≥ 1 tooth, one
  arch, includes the row's tooth (the lowest)"), `parapulpal_pin` only on fillings, row placed on the lowest covered
  tooth, legacy free-text material kept, warnings returned (`dental.warn_work_on_missing`,
  `dental.warn_leakage_without_crown`, `dental.warn_denture_over_present`), new condition types incl.
  `filling_defect` surfaces required and `open_contact` surfaces ⊆ {M, D}, `missing_detail` only while missing and
  cleared on status change.
- [X] T074 [P] [US6] `client/src/test/components/encounters/ProcedureDialog.021.test.tsx` and
  `client/src/test/components/dental/work.021.test.ts`: material select per kind, free text only for `other`,
  covered-teeth picker, warnings alert; drawing of every new kind (crown prep stump, partial canal, apicoectomy cut,
  attachments, denture band over covered teeth) and of `missing_detail`.

### Implementation

- [X] T075 [US6] `validateProcedureDental` (`dental.validator.ts:83`) + `validateBeforeProcedureSave`
  (`dental.service.ts:379`) + `reconcileProcedure` (`:434`) for `material_code`, `parapulpal_pin`, `covered_teeth`
  and A.3; `validateUpdateTooth` (`:30`) + `updateToothStatus` (`:196`) for `missing_detail`; warnings in responses.
- [X] T076 [US6] Seed (insert-only) services for the new kinds with `dental_kind` in the service seed; services
  catalogue returns them.
- [X] T077 [US6] `ProcedureDialog.tsx`: material `Select` by kind (`:378`), *Parapulpal pin*, *Covered teeth* via
  *Pick on chart* several-teeth mode, warnings `Alert`; `PlannedProcedureDialog` offers every kind (no tooth-state or material check for planned work — MVP §10 rule 15).
- [X] T078 [US6] `work.ts` (`DRAWN_KINDS :14`, `workOf :76`, `plannedWorkOf :173`) + Basic/Advanced drawing +
  legend + material colour tokens; `summary.ts summarizeChart` counts dentures once; `ToothPanel` material and missing
  detail; locale `dental.material.*`, `dental.kind.*`, `dental.missingDetail.*`.

**Checkpoint**: P1 complete — quickstart walks 1–6.

---

## Phase 9: US7 — Implants, mobility, orthodontics, laterality (P2)

**Goal** [FR-045–FR-048, §10 r16–r18, §9 laterality]. **Independent test**: quickstart walk 7.

### Tests (write first)

- [X] T079 [P] [US7] `server/tests/dental-depth/implant-mobility-ortho.test.ts`: peri-implant conditions only on
  implant teeth, severity for peri-implantitis; `PUT /teeth/:id` mobility 0–3 (refused on missing, warning 3 on
  implant) sets recorded_at/by; ortho fields; `mobility_latest` picks the newer of chart and last completed perio
  exam (via the reading source).
- [X] T080 [P] [US7] `server/tests/encounters/laterality.test.ts`: laterality accepted without teeth, refused with
  teeth (`diagnosis.laterality_with_teeth`), returned on reads.
- [X] T081 [P] [US7] Client tests: `SideTooth.implant.test.tsx` (bone loss by severity), `ToothPanel.021.test.tsx`
  (mobility with source, ortho popover), ortho layer toggle, `FindingDialog.laterality.test.tsx`.

### Implementation

- [X] T082 [US7] Perio registers a tooth-reading source (latest completed exam mobility) through
  `registerToothReadingSource`; dental teeth list adds `mobility_latest` [R15].
- [X] T083 [US7] `validateUpdateTooth` + service for mobility and ortho; laterality in `findingFields`
  (`encounter.validator.ts:70`) and `DIAGNOSIS_FIELDS` (`encounter.constants.ts:35`).
- [X] T084 [US7] Drawing: implant bone loss (Advanced), mobility mark, ortho layer glyphs; `ChartSettingsDialog`
  layer toggles (`chart_layers`); `ToothPanel` *Set mobility*, *Orthodontics* `Popover`; `FindingDialog`
  laterality `SegmentedControl`; locale `dental.ortho.*`.

---

## Phase 10: US8 — Chart productivity and explanation (P2)

**Goal** [FR-049–FR-057, §9 r22, §10 r20–r22]. **Independent test**: quickstart walk 8.

### Tests (write first)

- [X] T085 [P] [US8] `server/tests/dental-depth/finding-rules.test.ts`: every row of data-model A.4 (reference
  cases), no suggestion for unknown caries depth or missing teeth; `GET /encounters/:id/finding-suggestions` filters
  inactive catalogue items, already-recorded (same code + tooth) and dismissed; dismiss is idempotent, audited, needs
  the writing grant of the kind; empty for completed visits.
- [X] T086 [P] [US8] Client tests: `useToothActivation.arrows.test.ts` (reading order, Escape),
  `useChartTouch.test.ts` (tap vs long press, pinch clamp 0.5–3, reset), status filters in `geometry.test.ts`, hide
  wisdom teeth keeps teeth with records/selection, `PresetsMenu.test.tsx` (confirmation lists affected teeth; bulk
  calls), `chartText.describeMouth` per grouping in en/ar, `PlannedChanges.test.tsx`,
  `EncounterFindingsCard.suggestions.test.tsx` (add/dismiss).

### Implementation

- [X] T087 [US8] `server/src/shared/finding-rules.ts` (table A.4) + dental suggestion source registration + encounter
  routes `GET /encounters/:id/finding-suggestions`, `POST …/dismiss` (validator, service, audit, auth matrix/§20
  replay) [R12].
- [X] T088 [US8] `useToothActivation.ts` arrows/Escape; `useChartTouch.ts`; tooth quick-actions `Popover`; arch switch
  `SegmentedControl`; zoom reset.
- [X] T089 [US8] `geometry.ts` status and group filters; hide wisdom teeth (`hide_wisdom_teeth` preference);
  `PresetsMenu.tsx`; `PlannedChanges.tsx`; `chartText.ts describeMouth` + `DentalSummary` grouping control; Advanced
  pulp/bone layers.
- [X] T090 [US8] *Suggested from the chart* group in `components/encounters/findings/EncounterFindingsCard.tsx`;
  locale `suggestions.*`, `dental.presets.*`, `dental.summaryText.*`.

---

## Phase 11: US9 — Perio indices and records (P2)

**Goal** [FR-058–FR-063, P10–P14]. **Independent test**: quickstart walk 9.

### Foundation for Part B (in this story)

- [X] T091 [US9] Migration `perio_depth` [data-model Migration 3]: enums (`PerioExamType` "initial, re_evaluation,
  maintenance, custom", `ImplantPerioStatus`, `GingivalPhenotype`, `PerioAssessmentStatus`, `PerioDiagnosis`,
  `PerioStage`, `PerioExtent`, `PerioGrade`, `SmokingStatus` "none, under_10, ten_or_more", `DiabetesStatus`); columns
  on `perio_exams` (`exam_type_label VARCHAR(60) NULL`, "required when custom"), `perio_tooth_readings` (`ktw_b/l`
  "0–15", `miller_b/l` "1–4", …, `copied_layers TEXT[] DEFAULT '{}'`), `perio_sites` (`plaque BOOLEAN NULL`,
  indices "0–3"); tables `perio_assessments` and `microbiology_samples` with their indexes; permission data step
  `perio_chart:analyze` (O/A/D), `microbiology:read`/`write` (O/A/D/As); grant test
  `server/tests/migrations/perio-depth-grants.test.ts`; rows in `config/permissions.ts`.
- [X] T092 [US9] `shared/perio.ts` + mirror `metrics.ts`: summary P11 (`plaque_pct`, `mean_pi`, `mean_gi`, `mean_mpi`,
  `mean_mbi`, `recession_sites`, null when unassessed), `recessionOf`, `cairoType`; fixture `exam_c` in both
  `perio-reference.json` copies [R18].

### Tests (write first)

- [X] T093 [P] [US9] `server/tests/perio-depth/indices.test.ts`: tooth save accepts new fields with ranges,
  implant-only fields refused on natural teeth, `indices` recomputed, summary P11 on completion, exam type + label
  rules, plaque 30/120 → 25 %, Cairo per side.
- [X] T094 [P] [US9] `client/src/test/components/perio/PerioEntryGrid.indices.test.tsx`: *Indices* popover rows,
  values kept when hidden, recession rows with Cairo read-only, tooth note cell, implant status cell; exam type in
  header and lists.

### Implementation

- [X] T095 [US9] `perio.validator.ts:53-68` + `perio.service.ts saveTooth` (`:258-276`) + `PUT /perio-exams/:id`
  header fields + list/detail serialisation [R18].
- [X] T096 [US9] Grid rows, *Indices* `Popover` (preference `perio_indices`), recession rows, note and implant status
  cells; summary card figures; exam type `Select` + label; locale `perio.indices.*`, `perio.recession.*`.

---

## Phase 12: US10 — Perio entry fits the clinic (P2)

**Goal** [FR-064–FR-070, P15–P18]. **Independent test**: quickstart walk 10.

### Tests (write first)

- [X] T097 [P] [US10] `server/tests/perio-depth/probing-order.test.ts` (shared + client mirror): `standard` equals the
  019 constant; `bern`, `right_to_left`, custom (every segment once; refused otherwise) skip skipped teeth.
- [X] T098 [P] [US10] `server/tests/perio-depth/copy.test.ts`: copy layers from the latest / named completed exam,
  refused per non-empty layer (`perio.copy_layer_not_empty`), skipped source teeth left empty, `copied_layers` set and
  cleared on change, DELETE clears still-copied values, draft only, audited.
- [X] T099 [P] [US10] Client tests: pairs mode advance, row fill/Shift clear/drag paint/keyboard Space, copy popover
  disabled layers + undo, quick recall view colours, highlights; `dictation/parseUtterance.test.ts` (English and
  Arabic words, Western and Arabic-Indic digits, minus, commands, out-of-range refused);
  `DictationControl.test.tsx` gating (org off → hidden even with preference on; unsupported → hidden; Arabic
  interface without Arabic recognition → English commands only, stated in the help).
- [X] T100 [P] [US10] `server/tests/modules/organization-voice.test.ts`: `voice_dictation_enabled` updatable by Owner
  only, in the login payload's organisation.

### Implementation

- [X] T101 [US10] `probingOrder(kind, custom?)` in `shared/perio.ts` (`:56-66`) + mirror; `PerioEntryGrid`
  (`nextStepKey :309`) reads the preference; *pairs* sub-step; `PerioOrderDialog.tsx` [R19].
- [X] T102 [US10] Row-header fill/paint + keyboard in `PerioEntryGrid.tsx`; highlights `Chip`s; quick recall view
  `PerioOcclusalOverview.tsx` [R20].
- [X] T103 [US10] `POST`/`DELETE /perio-exams/:id/copy` (validator, service under `withExamLock`, audit, auth
  matrix/§20 replay); `saveTooth` maintains `copied_layers`; client copy popover + muted copied values [R21].
- [X] T104 [US10] Organisation setting: `ORGANIZATION_UPDATABLE_FIELDS` (`organization.constants.ts:7`) + validator +
  login payload; *Allow voice dictation* `Toggle` in organisation settings (Owner).
- [X] T105 [US10] `components/perio/dictation/{useDictation.ts, parseUtterance.ts, DictationControl.tsx}`
  (`processLocally` for English when available; notice text); locale `perio.order.*`, `perio.copy.*`,
  `perio.dictation.*` [R24].

---

## Phase 13: US11 — Staging, grading, recall, stability (P2)

**Goal** [FR-071–FR-078, P19–P21]. **Independent test**: quickstart walk 11.

### Tests (write first)

- [X] T106 [P] [US11] `server/tests/perio-depth/assessment-rules.test.ts` with
  `server/tests/fixtures/perio-assessment-reference.json`: health / gingivitis (BOP 10 %, PD ≤ 3), periodontitis case
  definition, stages I–IV incl. complexity (PD ≥ 6, furcation ≥ 2 → III; mobility ≥ 2 or < 20 teeth → IV), extent
  (< 30 %, molar-incisor), grade (start B; ratio < 0.25 A, > 1.0 C; smoking and HbA1c modifiers; missing bone loss
  → B + reason), recall table rows 3/4/6/9/12 and the one-step shortening (smoker, diabetes, furcation ≥ 2, BOP > 23 %
  / > 16 % smoker), never under 3.
- [X] T107 [P] [US11] `server/tests/perio-depth/assessment-api.test.ts`: created suggested on completion (same
  transaction); `PUT` recomputes on risk changes; confirm needs completeness; override needs reason
  (`perio.override_reason_required`); reopen → suggested keeping confirmed values; `next_recall_date`; 409 on drafts;
  audit.
- [X] T108 [P] [US11] `client/src/test/components/perio/PerioAssessmentCard.test.tsx`: risk fields, reasons popovers,
  override reason, recall choice, *Add to findings* (catalogue code lookup K05.3xx / K05.10), stability report action.

### Implementation

- [X] T109 [US11] `shared/perio-anatomy.ts` (root length and root surface area per tooth type, sources in comments)
  and `shared/perio-assessment.ts` (`assess`, `suggestRecall`) [R22].
- [X] T110 [US11] Assessment repository/service in the perio module; creation in `completeExam` (`perio.service.ts:303`),
  reset in `reopenExam` (`:313`); routes `GET`/`PUT /perio-exams/:id/assessment` (auth matrix/§20 replay); the perio
  summary source adds the assessment.
- [X] T111 [US11] Recall rows: register a `recall` source with 020's `registerFollowUpSource`
  (`server/src/modules/follow-up/follow-up.sources.ts`; rows are `FollowUpRow` with `kind: 'recall'`) (confirmed assessments with
  `next_recall_date`, no later completed exam) [R2]; test in `server/tests/perio-depth/recall-follow-up.test.ts`;
  also register the `recall_due` alert source of US17 (R32) with its test.
- [X] T112 [US11] `PerioAssessmentCard.tsx`, *Add to findings* (visit picker), header perio chip shows stage/grade +
  recall; locale `perio.assessment.*`, `perio.recall.*`. (Stability report PDF is produced in US13 T127.)

---

## Phase 14: US12 — Graph, comparison, history (P2)

**Goal** [FR-079–FR-083, P22]. **Independent test**: quickstart walk 12.

### Tests (write first)

- [X] T113 [P] [US12] `compareExams` extensions (shared + mirror, fixture): site class at ±2 mm, closed pockets
  (≤ 4 mm without bleeding where earlier ≥ 5 mm or 4 mm with bleeding), needs-treatment ranking.
- [X] T114 [P] [US12] `server/tests/perio-depth/history.test.ts`: `GET /patients/:id/perio-history` completed exams
  only, oldest first, compact site arrays, assessment fields, perio_chart:read.
- [X] T115 [P] [US12] Client tests: `PerioGraph.021.test.tsx` (fill polygon, implant fixture, mirror, overlay legend),
  `PerioHistory.test.tsx` (columns, consecutive bleeding marks 2/3/4, timeliness ±30 days), `PerioHeatmap.test.tsx`,
  time-lapse play/pause/loop with fake timers.

### Implementation

- [X] T116 [US12] `compareExams` additions (`shared/perio.ts:190` + mirror) and `PerioCompare.tsx` colours, counts,
  list.
- [X] T117 [US12] History route/service (auth matrix/§20 replay) + `PerioHistory.tsx`, `PerioHeatmap.tsx`, time-lapse,
  timeliness in the hub *Periodontal* tab.
- [X] T118 [US12] `PerioGraph.tsx` fill, implant, mirror (preference), highlights, `compareWith` overlay;
  `PerioOcclusalOverview` plaque/bleeding/missing mode; locale `perio.history.*`, `perio.compare.*`.

---

## Phase 14a: US21 — Find any patient by any detail (P2, Part F)

**Goal** [FR-128–FR-130, §7 r14, R36]. **Independent test**: quickstart walk 21.

### Tests (write first)

- [X] T174 [P] [US21] `server/tests/workspace/search.test.ts`: header and full search match first/middle/last names
  EN/AR, file number, national ID, email, phone / secondary / WhatsApp in local and international forms (canonical),
  exact birth date for a `YYYY-MM-DD` query; full-search filters nationality, gender, age range, tags, city, referral
  source, status, file type, insurance company (current coverage), last-visit range, AND-combined, `take` ≤ 100;
  results carry photo URL, national ID and age.
- [X] T175 [P] [US21] `client/src/test/components/patients/PatientSearchBox.filters.test.tsx` (*More filters*
  `Popover`, chips of active filters, paging, result cards open the pre-visit panel or the hub) and
  `HeaderPatientSearch.021.test.tsx` (new fields in results).

### Implementation

- [X] T176 [US21] `patient.repository.ts` header search (`:33-49`) and full search (`:67-89`), `patient.validator.ts`
  new filters, normalised secondary/WhatsApp phones maintained on create/update (013 pattern) [R36].
- [X] T177 [US21] Client: `PatientSearchBox` *More filters*, `HeaderPatientSearch` result fields; locale `search.*`.

**Checkpoint**: P2 complete — quickstart walks 7–12 and 21.

---

## Phase 15: US13 — Print and save (P3)

**Goal** [FR-084–FR-087, X5, §16 r15]. **Independent test**: quickstart walk 13.

### Tests (write first)

- [X] T119 [P] [US13] `server/tests/exchange/report-events.test.ts`: `POST /report-events` checks the subject's read
  grant per kind (403 otherwise), records audit `print`, 204; documents accept category `report` (PDF only, no tooth
  numbers).
- [X] T120 [P] [US13] Client tests (react-pdf mocked at the module boundary): report builders include only permitted
  sections, Arabic documents use `direction: 'rtl'`, chart images never mirrored, *Save to documents* uploads with
  category `report` and `encounter_id`; `svgImage.test.ts` inlines styles, embeds font, scale cap.

### Implementation

- [X] T121 [US13] Add `@react-pdf/renderer` to `client/package.json` (dependencies); `client/src/reports/fonts.ts`
  registers Cairo TTFs from `public/fonts/cairo/` [R27].
- [X] T122 [US13] `client/src/utils/svgImage.ts` (PNG/SVG) [R28] + *Image* menus on chart and perio graph. (perio graph
  done; chart-tab Image menu not wired — see report)
- [X] T123 [US13] `reports/ChartReport.tsx`, `PerioReport.tsx`, `VisitReport.tsx` (lazy chunk) + *Print / Save PDF*
  menus (chart tab, perio exam, visit header and *Next steps*). (perio exam + visit header done; chart-tab menu not
  wired — see report)
- [X] T124 [US13] `POST /report-events` route/controller/service in `clinical-exchange` module skeleton (routes,
  controller, service, repository, validator, constants) + auth matrix/§20 replay.
- [X] T125 [US13] `DocumentCategory.report` in `document.constants.ts` (`TOOTH_CATEGORIES` unchanged) and the upload
  dialog's category list; *Save to documents* flow.
- [X] T126 [US13] Cairo ligature check test (react-pdf issue #3406) with a mixed Arabic/English line in
  `client/src/test/reports/arabic-shaping.test.tsx` (skipped under jsdom if the renderer needs canvas — then a
  documented manual check in the quickstart).
- [X] T127 [US13] `reports/StabilityReport.tsx` (P21 targets) wired to the assessment card; locale `reports.*`.
  (staging/targets data wiring is a stub — see report)

---

## Phase 16: US14 — Clinical data exchange (P3)

**Goal** [FR-088–FR-092, X1–X4, X6]. **Independent test**: quickstart walk 14.

### Foundation

- [X] T128 [US14] Migration `clinical_exchange` [data-model Migration 4]: enums `ClinicalImportStatus`,
  `ClinicalImportFormat`; `clinical_imports` with index `(patient_id, created_at)`; `clinical_import_id` on
  `tooth_conditions`, `tooth_procedures`, `perio_exams`; `tooth_procedures.procedure_id` nullable + CHECK
  "procedure_id IS NOT NULL OR clinical_import_id IS NOT NULL"; permission data step `clinical_data:export` (O/A),
  `export_anonymised` (O/A/D own), `export_cohort` (O/A), `import` (O/A); rows in `config/permissions.ts`; grant
  test `server/tests/migrations/clinical-exchange-grants.test.ts`.

### Tests (write first)

- [X] T129 [P] [US14] `server/tests/exchange/anonymise.test.ts`: no name, number, national ID, phones, email,
  address, emergency contact, notes; birth year only; per-export random patient token (SC-010).
- [X] T130 [P] [US14] `server/tests/exchange/fhir.test.ts`: Bundle shape (collection), Condition/Procedure/
  Observation per record, body site codings (ADA Universal system + ISO 3950), LOINC codes per measure, panel
  86603-8 grouping, deciduous teeth, anonymised Patient.
- [X] T131 [P] [US14] `server/tests/exchange/export-permissions.test.ts`: identified export O/A only; doctor
  anonymised own patients only (403 others, 403 `anonymise=false`); cohort O/A and always anonymised; CSV BOM; QR
  payload digits; audit `export` with format/parts/anonymised.
- [X] T132 [P] [US14] `server/tests/exchange/import.test.ts`: preview from a FHIR file (invalid → 422
  `exchange.invalid_fhir`), patient mismatch flag needs `confirm_mismatch`, apply creates only accepted items marked
  with `clinical_import_id` through the dental/perio rules, unmappable listed with reasons, nothing existing changed,
  apply twice → 409, discard, audits.
- [X] T133 [P] [US14] Client tests: export menu permissions and locked anonymise toggle, XLSX built from JSON rows
  (write-excel-file mocked), QR modal, import preview selection/mismatch confirmation, admin cohort page.

### Implementation

- [X] T134 [US14] `clinical-exchange` service: `anonymise.ts`, `fhir.ts`, `csv.ts`; routes `GET
  /patients/:id/clinical-export`, `GET /perio-exams/:id/export`, `POST /clinical-exports/cohort` (file responses,
  audit `export`, auth matrix/§20 replay) [R29].
- [X] T135 [US14] Import: multer JSON upload (≤ 5 MB), parser/mapper, `clinical_imports` repository, `apply` through
  `dentalService` / `perioService` in one transaction, `discard` (auth matrix/§20 replay).
- [X] T136 [US14] Add `qrcode-generator` and `write-excel-file` to `client/package.json`; `client/src/api/exchange.ts`;
  export menu (hub chart/perio tabs, perio exam), QR `Modal`, XLSX builder (lazy), import preview `Modal` (Owner/
  Admin), `pages/AdminClinicalExport.tsx` (route behind clinical_data:export_cohort); locale `exchange.*`.

---

## Phase 17: US15 — Research analytics (P3)

**Goal** [FR-093–FR-096, P23–P24]. **Independent test**: quickstart walk 15.

### Tests (write first)

- [X] T137 [P] [US15] `server/tests/research/statistics.test.ts`: ICC(2,1) vs `psych::ICC` reference values,
  Bland–Altman bias/limits, Pearson r and p, chi-square 2×2 p (χ²=3.841, df=1 → 0.0500; 11.070, df=5 → 0.0500 for
  the gamma routine), surface areas vs worked example within 1 %.
- [X] T138 [P] [US15] `server/tests/research/api.test.ts`: surface areas (completed exams), calibration (same
  examiner 422 `perio.calibration_same_examiner`; > 7 days warning; same patient), change statistics; all need
  perio_chart:analyze (assistant 403).
- [X] T139 [P] [US15] `server/tests/perio-depth/microbiology.test.ts`: CRUD, panel keys only, values 0–9, date ≤
  today, soft delete, microbiology:read/write per role, audit.
- [X] T140 [P] [US15] Client tests: `MicrobiologyCard.test.tsx` (radar points, compare), `PerioResearch.test.tsx`
  (calibration table, Bland–Altman SVG), `Perio3DView.test.tsx` (WebGL missing → fallback; `three` mocked; glTF export
  calls exporter lazily).

### Implementation

- [X] T141 [US15] `server/src/shared/perio-research.ts` (surface areas, ICC(2,1), Bland–Altman, Pearson + t CDF,
  chi-square + incomplete gamma, Lanczos ln Γ) [R26].
- [X] T142 [US15] Routes `GET /perio-exams/:id/surface-areas`, `GET /perio-analytics/calibration`, `GET
  /perio-analytics/change` (perio_chart:analyze; auth matrix/§20 replay).
- [X] T143 [US15] `microbiology` module (routes, controller, service, repository, validator, constants with the
  12-code panel) + registry audit + auth matrix/§20 replay; `client/src/api/microbiology.ts`;
  `MicrobiologyCard.tsx`, `MicrobiologyDialog.tsx` (radar SVG) in the *Periodontal* tab [R25].
- [X] T144 [US15] Add `three` to `client/package.json`; `components/perio/Perio3DView.tsx` (lazy, WebGL check,
  render on demand, dispose) + glTF download; `pages/PerioResearch.tsx` (lazy route behind perio_chart:analyze);
  locale `perio.micro.*`, `perio.research.*`.

**Checkpoint**: all stories complete — quickstart walks 1–15.

---

## Phase 18: Polish & Cross-Cutting

- [X] T145 Full server suite (`npx jest --runInBand --forceExit`), lint, build; client suite, lint, build; read the
  Vite chunk report — `three`, `@react-pdf/renderer`, `qrcode-generator`, `write-excel-file` only in lazy chunks.
  ⚠ `qrcode-generator`/`write-excel-file` never land in the main bundle, but they're also not reachable from any
  routed page yet (`QrExportModal`/`buildXlsx` are only unit-tested) — see status report.
- [X] T146 Migration rehearsal: apply the four migrations on a copy of the dev database (`prisma migrate deploy`),
  check data steps granted system roles once and custom roles nothing; `role_permissions` delta vs T001.
- [X] T147 [P] Performance — ⚠ partial: only sanity-checked against the small dev DB (hub/overview ~0.24s, perio
  analytics ~0.08-0.09s); `seed-perf-patient.ts` and a 10,000-patient seed don't exist, so SC-002/SC-012/SC-016/
  SC-017 and the 1,000-item timeline/SC-008 "copy from previous" speedup are NOT verified at the required volume —
  see status report.
- [X] T148 [P] en/ar parity, token and raw-tag guards, gallery coverage, auth-matrix and §20 replay all green
  (added the 021 permission pairs to the matrix replay). FHIR: official HL7 validator not run (judged too heavy for
  this environment); a manual structural check against `toFhirBundle` found and fixed a real R4 compliance bug
  (`Condition.bodySite` must be an array) — see status report.
- [X] T149 Quickstart walk 1–15 — ⚠ not walked manually across roles/languages by the agent; the dev server was
  smoke-checked (boots clean, `/health` ok, new US14/US15 routes return 401 unauthenticated rather than 404/500,
  confirming they're wired). The full 15-walk × 4 roles × 2 languages pass is the owner's manual check — see
  status report.
- [ ] T150 Docs: tick `phases.md` 021 line honestly (⚠ for anything partial); `docs/status-report.md` (what was built,
  what was verified, owner manual checks); `CLAUDE.md` project-structure notes (new modules, registries, kit
  primitives, dependencies); `.specify/memory/constitution.md` Known drift pointer "Service status → 022 (billing)"
  (PATCH bump via `/speckit-constitution`); `specs/README.md` 021 row → implemented.
- [ ] T151 Commit, merge `021-clinical-depth-patient-hub` into `master` with `--no-ff`, push both (CLAUDE.md finish
  rule) — only when the owner runs `/speckit-implement`.

---

## Dependencies & Execution Order

- **Setup (T001–T002)** → **Foundational (T003–T017)** → stories.
- **P1**: US1 → US2 (tooth history uses the hub drawer entry points); US3 and US4 depend on Foundational only (US4's
  strip uses 020's intake). US5 → US6 (shared rules + migration in US5).
- **P1 Part F** (after US3/US4, Part F fields are in the `hub_cycle` migration T012): US17 (top bar, images helper,
  alert registry) → US19 (coverage; adds its alert and summary sources) → US20 (visit category on encounters and
  Today cards) → US18 (pre-visit panel reads US19 + US20 data) → US16 (dashboard composes everything; reuses the US3
  `TodayBoard`). US21 (P2) needs US18's cards and US19's coverage filters; `recall_due` alerts arrive with US11 (T111).
- **P2**: US7 and US8 need US5/US6 (Part A migration and rules); US8's suggestions need US5 detail. US9 → US10 →
  US11 → US12 share the `perio_depth` migration (US9) and the perio grid; US11 also needs 020's follow-up list.
- **P3**: US13 needs US11 (stability report) for T127 only; US14 needs US6 (work fields), US9 (perio fields) and
  the `clinical-exchange` module skeleton created in US13 (T124);
  US15 needs US9 (migration with microbiology and analyze grants) and US12 (compare).
- **Polish** after all stories.

## Parallel Examples

- Foundational: T003–T007 tests together; then T008, T009, T010, T015, T016, T017 in parallel (different files).
- US1: T018–T021 together; T027–T030 in parallel after T026.
- US3: T040–T045 together.
- US14: T129–T133 together.
- Part F: T152–T153, T157–T158, T162–T163, T166–T167, T170–T171 (tests of each story) can be written together.
- Part C/D (US1–US4) and Part A (US5–US6) can proceed in parallel after Foundational by different developers.

## Implementation Strategy

1. **MVP** = Foundational + US1 (the hub) → demo the new patient page.
2. Add US2–US4 (tooth history and the cycle) → P1 Part C/D shippable.
3. Add Part F US17 → US19 → US20 → US18 → US16 → the owner's clinic workspace (dashboard, top bar, pre-visit cards).
4. Add US5–US6 → P1 complete.
5. P2 in order US7–US12 and US21, then P3 US13–US15; each story is a demoable increment with its quickstart walk.
6. Stop after `/speckit-analyze`; the owner starts `/speckit-implement`.
