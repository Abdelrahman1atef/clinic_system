---
description: "Task list for 015 workflow power tools"
---

# Tasks: Workflow Power Tools

**Input**: Design documents in `specs/015-workflow-power-tools/`: plan.md, spec.md, research.md (R1–R18),
data-model.md, contracts/endpoints.md, contracts/ui.md and quickstart.md. Step IDs are defined in
`docs/audits/2026-09-27-step-audit.md`; MVP spec v1.7 is commit `57d526e`.

**Tests**: required (constitution IX). Each story's tests describe its acceptance scenarios and edge cases; write
them first and see them fail. Existing tests that exercise a flow this feature changes (archive confirmation, reset
redirect, calendar columns) are updated in the same task.

**Organization**: by the spec's user stories (US1–US6). The step ID(s) or FR follow each task in brackets.

**Constraints**:
- One server Jest run at a time (`npx jest --runInBand --forceExit`); stop the API dev server before
  `prisma generate` (Windows EPERM).
- All UI text through `t()` with keys in `client/public/locales/en/translation.json` **and** `…/ar/…`; all API
  messages as keys in `server/src/config/locales/{en,ar}/translation.json`.
- Only `components/ui` primitives and token classes; no raw `<input>`/`<button>` outside the kit.
- Every new action is gated by the grant of the action it performs (FR-024), in the UI and on the server.
- Four-segment routes record their own audit entries through `auditService.record` — one per item (FR-025, R1, R2, R12).
- Every new route is added to `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts` and to `ROUTES` in
  `server/tests/rbac/matrix.test.ts` (six roles replayed) in the task that creates it.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the dev-DB baseline for the migration rehearsal (`SELECT count(*) FROM waitlist_entries`, `SELECT count(*) FROM treatment_plans`) in the scratchpad, and confirm Postgres (5433) and Redis are up.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: the MVP v1.7 columns, the availability cache helper and the two kit changes. Every story depends on
this phase.

- [X] T002 Migration (data-model.md): in `server/prisma/schema.prisma` add `appointment_id String? @unique @db.Uuid` + relation `appointment Appointment? @relation(fields: [appointment_id], references: [id], onDelete: SetNull)` to `model WaitlistEntry` (back-relation `waitlist_entry WaitlistEntry?` on `Appointment`), and `acknowledgment_document_id String? @db.Uuid` + relation `acknowledgment_document Document? @relation("PlanAcknowledgmentDocument", fields: [acknowledgment_document_id], references: [id], onDelete: SetNull)` to `model TreatmentPlan` (back-relation on `Document`). Hand-write `server/prisma/migrations/<ts>_workflow_power_tools/migration.sql` exactly as data-model.md (CRLF like the others); apply with `npm run prisma:deploy`, run `prisma generate`; `prisma migrate diff` against `clinic_system_shadow` is empty. (§8 rule 13, §11 rule 3)
- [X] T003 `server/src/shared/cache.ts`: export `availabilityPrefixes(branchId)` → `[\`appt:${branchId}:\`, \`slots:${branchId}:\`]` and `invalidateAvailability(branchId)` (both prefixes via `invalidatePrefix`, never throws); make `cacheKeys.branch` / `cacheKeys.slotsPrefix` in `server/src/modules/appointment/appointment.constants.ts` use the same strings. Unit test in `server/tests/config/cache.test.ts` (or the existing cache test file): both prefixes cleared, a Redis failure is swallowed. (R3, FR-021)
- [X] T004 [P] Kit `client/src/components/ui/Toast.tsx`: `show({ variant, message, duration?, action?: { label: string; onClick: () => void } })`; the action renders a kit `Button` (small, ghost) after the message; activating it runs `onClick` then dismisses; clicking the toast body still dismisses without running it; the action button stops propagation. Tests in `client/src/test/ui/Toast.test.tsx` (action runs once and dismisses; keyboard Enter on it; body click does not run it; duration 10 000 respected with fake timers). Gallery entry in `client/src/pages/dev/Gallery.tsx` (en + ar). (R16, FR-016)
- [X] T005 [P] `client/src/styles/effects.css`: `.cal-unavailable` — `repeating-linear-gradient` hatching built only from `var(--color-border)` and `var(--color-surface-subtle)`; `client/src/test/tokens.test.ts` and `design-system.test.ts` stay green. (R7)

**Checkpoint**: migration applied, cache helper and Toast tests green.

---

## Phase 3: User Story 1 — Book in fewer steps (Priority: P1) 🎯 MVP

**Goal**: *Next available*, a calendar with every working doctor and shaded unavailable time, *Book* on waitlist
entries, inline registration in the booking dialog.

**Independent Test**: spec US1 — *Next available* sets date + slot; an empty day shows every working doctor's column
with off-hours shaded; *Book* on a waitlist entry marks it booked with the number; a new walk-in is registered inside
the booking dialog.

### Server

- [X] T006 [US1] Next available (R6, contracts/endpoints.md): in `server/src/modules/appointment/appointment.repository.ts` add `findOpenHoursAllDays(branch_id)`, `findScheduleAllDays(user_id, branch_id)` (is_available), `findHolidaysBetween(branch_id, from, to)`, `findProviderBookingsBetween(provider_id, from, to)` (BLOCKING_STATUSES); in `appointment.availability.ts` a pure `firstFreeSlot(days: AvailabilityInput-per-date iterator, duration, stepFor, notBeforeToday)`; in `appointment.service.ts` `nextAvailable(q, actor)` — branch/provider checks as `availableSlots`, duration as `availableSlots`, `from = max(q.from ?? today, today)` in the organisation timezone, horizon `NEXT_AVAILABLE_DAYS = 60` in `appointment.constants.ts`, today uses `notBefore = now.minutes`; returns `{ date, start_time, end_time, duration } | null`. Validator `validateNextAvailable` (provider_id uuid required; from YYYY-MM-DD; duration 5–480; service_id, branch_id uuid) and route `GET /next-available` **before** `/:id` in `appointment.routes.ts` with `requirePermission('appointments','read')`; controller via `successResponse`. Tests `server/tests/appointments/next-available.test.ts`: first free slot today after now; skips a holiday (exact and recurring), a fully booked day, the provider's break and off-schedule days; duration from service; `from` in the past → today; none within 60 days → `data: null`; unknown provider → 404. Add to auth-matrix `CONTRACT` and rbac `ROUTES` (`appointments:read`). (S007-1b, FR-001)
- [X] T007 [US1] Calendar availability (R7): `appointment.service.ts` `calendar()` adds `availability: [{ date, holiday, open, providers }]` for every day shown (open = `availability.openIntervals`, providers = `availability.availableIntervals` per shown provider; holiday → `[]` and the holiday's name from the exact row or the recurring row) and, for the day view, empty groups for every shown provider (group_by provider: active providers of the branch via a repository `findActiveProviders(organization_id, branch_id)` whose availability that day is non-empty, plus any with appointments; `provider_id` filter → that one only; scope own → only the actor) or every active room (`findActiveRooms(branch_id)`; unassigned group kept when it has items). Group order: providers by first/last name, rooms by name. Queries are loaded once per request (hours all days, schedules of the shown providers, holidays in range, recurring holidays). Tests `server/tests/appointments/calendar-availability.test.ts`: empty day lists both providers with their intervals; a provider without a schedule gets the branch open time minus the break; a holiday day has `holiday: 'Eid'` and empty intervals; scope own (doctor) sees only their column; room grouping lists every active room; week view has 7 availability entries for the one provider. Update any assertion in `server/tests/appointments/calendar-waitlist-providers.test.ts` that counted groups. (S007-3, FR-002)
- [X] T008 [US1] Booking from a waitlist entry (R10): validator `uuidBody('waitlist_id', true)` in `validateCreateAppointment`; `APPOINTMENT_CREATE_FIELDS` unchanged (no `rescheduled_from`); `createAppointment(body, actor, meta, opts?: { rescheduledFrom?: string })` stops reading `body.rescheduled_from`; when `waitlist_id` is given: load the entry (`waitlist.repository` `findById` scoped to the organisation) → must match the booking branch and patient and be `waiting`/`contacted` (else 409 `errors.waitlist_not_bookable`), and the caller must hold `appointments:update` at any scope (`permissionService.effectivePermissions`, else 403 `errors.forbidden`); `repo.createLocked(data, conflicts, afterCreate?)` runs `afterCreate(tx, created)` inside the transaction → `waitlistRepository.markBookedTx(tx, id, appointment_id)` = `updateMany({ where: { id, status: { in: ['waiting','contacted'] } }, data: { status: 'booked', appointment_id } })`, 0 rows → `throw new BookingConflict('errors.waitlist_not_bookable')`; after commit `auditService.record` an `update` of `waitlist_entry` with `changes: { status: {before, after: 'booked'}, appointment_id: {before: null, after} }`. `waitlist.repository` list/find include `appointment: { select: { id, appointment_number, date, start_time } }`. Locale keys `errors.waitlist_not_bookable` (en/ar). Tests `server/tests/appointments/waitlist-booking.test.ts`: booking with a waiting entry → 201, entry booked with `appointment_id`, two audit entries; contacted works; booked/expired entry → 409 and **no appointment created**; other patient → 409; a caller without `appointments:update` (custom role with create only) → 403; a booking conflict → entry unchanged; `rescheduled_from` in the body is ignored; the waitlist list returns `appointment`. (S007-8, FR-004, FR-008)

### Client

- [X] T009 [P] [US1] API (contracts/endpoints.md): `client/src/api/appointments.ts` — `nextAvailable(q)`; `CalendarData.availability` (`Interval = { start_time; end_time }`); `create` accepts `waitlist_id`; `client/src/api/waitlist.ts` — `WaitlistEntry.appointment?: { id; appointment_number; date; start_time } | null`. Update `client/src/test/mocks/api.ts` fixtures. (US1)
- [X] T010 [US1] `client/src/components/appointments/BookAppointmentDialog.tsx`: *Next available* button beside the date (enabled once a provider is chosen; busy state) → `nextAvailable({ provider_id, from: date, duration? })` → sets date, reloads slots, selects the returned start; `null` → inline `Alert` `appointments.next_available_none`; new prop `waitlistId?: string` sent as `waitlist_id`; on 409 `errors.waitlist_not_bookable` show the reason and keep the dialog. Tests in `client/src/test/pages/Appointments.test.tsx` (booking dialog block): sets date and slot; none → message; request carries the chosen date. (S007-1b)
- [X] T011 [US1] `client/src/components/appointments/CalendarGrid.tsx` + `client/src/pages/Appointments.tsx` (R7): grid takes `availability` and `now` (today + minutes); per column resolve intervals (provider column → `providers[col.key]`, room column → `open`, week view → `providers[providerId]` of that day); a cell is available when `[t, t+step]` lies inside one interval and is not in the past; unavailable cells render a non-interactive `div` with `cal-unavailable` (no tab stop, `aria-hidden`), available cells keep the ghost `Button`; column header shows the holiday name; the "no columns" message only when the server returns no groups; `onSlotClick` passes `room_id` for room columns and `Appointments.tsx` forwards it to the booking dialog; grid bounds from the earliest/latest open time across the shown days (fallback 08:00–18:00). Tests in `client/src/test/pages/Appointments.test.tsx`: shaded before opening, in the break and in the past; empty day renders both providers' columns; holiday name shown and no cell bookable; clicking a room cell preselects the room. (S007-3, FR-002, FR-003)
- [X] T012 [US1] `client/src/pages/Waitlist.tsx`: rows `waiting`/`contacted` show *Book* when `can('appointments','create') && can('appointments','update')` → opens `BookAppointmentDialog` in place with `{ patient, provider_id, date: preferred_date, waitlistId }`; on booked → toast `waitlist.booked_toast { number }` + reload; booked rows show `waitlist.booked_as { number, date, time }`; *Mark booked* stays. Tests in `client/src/test/pages/Waitlist.test.tsx`: *Book* pre-fills and the POST carries `waitlist_id`; hidden for a role without update; booked row shows the number. (S007-8)
- [X] T013 [US1] Inline registration (R11): `client/src/components/patients/PatientPicker.tsx` optional `onCreateNew(query)` → *New patient* action under the results and a "No patients found" state with the same action; new `client/src/components/patients/QuickPatientDialog.tsx` (Modal; first name, last name, phone, gender `SegmentedControl`, date of birth; query prefill — digits → phone, else split into first/last; debounced `patientsApi.duplicates` with *Use this patient*; `POST /patients` with `branch_id`; field errors via `useFieldErrors`; `onCreated(patient)`); `BookAppointmentDialog` passes `onCreateNew` only when `can('patients','create')` and renders `QuickPatientDialog` as a sibling **outside** its `<form>`; on created the picker selects the patient and every other field keeps its value. Tests `client/src/test/components/patients/QuickPatientDialog.test.tsx` (prefill, duplicate → *Use this patient*, validation error focus) and in `client/src/test/components/patients/PatientPicker.test.tsx` (*New patient* shown only with the prop; no-results state); booking test: details kept after registering; a doctor role sees no *New patient*. (S008-2, FR-005)
- [X] T014 [US1] Locale keys for T010–T013 (`appointments.next_available`, `appointments.next_available_none`, `appointments.holiday_column`, `waitlist.book`, `waitlist.booked_toast`, `waitlist.booked_as`, `patients.new_patient`, `patients.no_results`, `patients.quick_register_title`, `patients.use_this_patient`, …) in `client/public/locales/en/translation.json` and `…/ar/…`; `client/src/test/locales.test.ts` green.

**Checkpoint**: US1 server and client tests green.

---

## Phase 4: User Story 2 — Reschedule by dragging (Priority: P1)

**Goal**: drag a scheduled/confirmed block to an available cell and confirm; the move is atomic and never collides
with itself.

**Independent Test**: spec US2 — a 60-minute 10:00 appointment dragged to 10:30 is rescheduled; a drop on shaded time
does nothing; a doctor cannot drop on another doctor's column.

- [X] T015 [US2] Server reschedule (R8): `appointment.service.ts` `reschedule` — `assertBookable(ctx, date, candidate, existing.id)` and `conflictKey(…, existing.id)` for the new time; with scope `own`, a `provider_id` ≠ actor → 403 `errors.forbidden`; new `repo.rescheduleLocked(createData, oldId, cancelData, conflicts)` in `appointment.repository.ts` — the same advisory lock as `createLocked` (new provider + date), `conflicts()`, `tx.appointment.create`, then `tx.appointment.updateMany({ where: { id: oldId, status: { in: ['scheduled','confirmed'] } }, data: cancelData })`, 0 rows → throw `AppError(409,'errors.invalid_transition')` (rolls back); `rescheduled_from` passed via the internal option only; cache invalidation after commit. Tests `server/tests/appointments/reschedule.test.ts`: 60-min 10:00 → 10:30 succeeds (was refused); to a slot occupied by another appointment → 409 and the old one still scheduled; outside hours → 422, old unchanged; completed → 409; doctor (own) to another provider → 403, to own later time → 200; admin override still works; the new appointment keeps service/type/priority/source/notes and `rescheduled_from`; the old one is cancelled with reason `rescheduled`. (S007-6, FR-007)
- [X] T016 [P] [US2] `client/src/components/appointments/RescheduleConfirmDialog.tsx` (new): shows old → new date, time, provider and room (names from props), optional reason `Textarea`; *Reschedule* → `appointmentsApi.reschedule(id, { date, start_time, provider_id?, room_id?, reason? })`; success → `onDone(appointment)`; refusal → `Alert` with the server message, dialog stays; busy state disables the buttons. Tests `client/src/test/components/appointments/RescheduleConfirmDialog.test.tsx`. (S007-6)
- [X] T017 [US2] Drag and drop in `client/src/components/appointments/CalendarGrid.tsx` (R9): blocks the user may move (`canDrag(a)`: status scheduled/confirmed, `can('appointments','update')`, scope own → own) are wrapped in a `draggable` `div` (`onDragStart` sets `text/plain` = id and the dragged appointment in state; `onDragEnd` clears); available cells accept drops (`onDragOver` → `preventDefault` + highlight class when `canDrop(col)` — scope own → own column only; `onDrop` → `onMove(appointment, { date, start_time, provider_id?, room_id? })` unless the target equals the current place); blocks being saved are not draggable. `client/src/pages/Appointments.tsx` opens `RescheduleConfirmDialog` from `onMove` and reloads on done. Tests in `client/src/test/pages/Appointments.test.tsx` using `fireEvent.dragStart/dragOver/drop` with a stub `dataTransfer`: drop on another time opens the dialog with old/new values and posts on confirm; drop on a shaded cell or the same cell does nothing; a completed block is not draggable; as a doctor, another doctor's column does not accept the drop; Arabic layout keeps the same targets. (S007-6, FR-006)
- [X] T018 [US2] Locale keys (`appointments.reschedule_confirm_title`, `appointments.move_from`, `appointments.move_to`, `appointments.rescheduled`, `appointments.drag_hint`) en + ar.

**Checkpoint**: US1 + US2 green — the MVP.

---

## Phase 5: User Story 3 — Chart power tools (Priority: P2)

**Goal**: bulk tooth status, *Treat* from a condition, *Plan procedure* on one tooth, markers on teeth with
X-rays/photos.

**Independent Test**: spec US3.

- [X] T019 [US3] Server bulk status (R12): validator `validateBulkToothStatus` (`uuidParam('id')`, `uuidArray('tooth_ids')` with max `MAX_BULK_TEETH` = 52, `enumIn('status', TOOTH_STATUSES, false)`); `dental.service.ts` `setStatusBulk(chartId, body, actor, meta)` — chart in organisation (404), `assertPatientWritable`, all ids in the chart (404 `errors.tooth_not_found`), one transaction updating teeth whose status differs (`dental.repository.ts` `updateTeethStatusTx`), `touchChart`, one `auditService.record` per changed tooth (`update`, `tooth_record`, `changes: { status: { before, after } }`, description `bulk:${chartId}`); response `{ updated: ToothDto[], unchanged }`; controller + route `POST /dental-charts/:id/teeth/status/bulk` with `requirePermission('dental_chart','write')`; message `messages.teeth_status_updated` (en/ar). Tests `server/tests/dental/status-bulk.test.ts`: four teeth → missing, four audit entries; one already missing → `unchanged: 1`, three entries; a tooth of another chart → 404 and nothing changed; inactive patient → 409 `errors.patient_inactive`; empty array → 400. auth-matrix + rbac (`dental_chart:write`). (S010-2b, FR-009)
- [X] T020 [US3] Server tooth counts (R17): `document.repository.ts` `toothTagged(patient_id, viewer)` (`category in [xray, photo]`, `archived_at: null`, `privacyWhere(viewer)`, select `tooth_numbers`); `document.service.ts` `toothCounts(patientId, user)` (patient in organisation, else 404) → `{ counts }`; route `GET /tooth-counts` on `patientDocumentRoutes` with `requirePermission('documents','read')`. Tests `server/tests/documents/tooth-counts.test.ts`: counts per tooth across two X-rays; archived and `lab_report` not counted; a private X-ray counted for a provider, not for an assistant (non-provider); receptionist → 403. auth-matrix + rbac (`documents:read`). (S012-12, FR-012)
- [X] T021 [P] [US3] API: `client/src/api/dental.ts` `setStatusBulk(chartId, tooth_ids, status)`; `client/src/api/documents.ts` `toothCounts(patientId)`.
- [X] T022 [US3] `client/src/components/dental/SelectionCard.tsx`: *Set status* `SegmentedControl` (no preselection, disabled while saving) for `canWrite`; `client/src/components/dental/DentalChartSection.tsx` handler → `setStatusBulk` → toast `dental.bulk_status_done { count, status }` → refresh teeth in place, keep the selection; refusal → toast with the message. Tests in `client/src/test/components/dental/SelectionCard.test.tsx` and `DentalChartSection.test.tsx`: one request with the selected ids; selection kept; hidden without write. (S010-2b)
- [X] T023 [US3] *Treat* (R13): `client/src/components/dental/work.ts` `kindForCondition(condition)` per MVP §10 rule 10 (caries/root_caries → filling; pulpitis/pulp_necrosis/periapical_lesion → root_canal; calculus → scaling; retained_root → extraction; else null) with tests in `client/src/test/components/dental/work.test.ts`; `client/src/components/encounters/ProcedureDialog.tsx` prop `initialTooth?: { tooth_number; surfaces; kind: DentalProcedureKind | null; resolves_condition_ids: string[] }` pre-filling tooth, surfaces, kind and the resolves checkboxes (still editable); `ToothPanel.tsx` shows *Treat* on active/monitoring conditions when `onTreat` is given; `DentalChartSection.tsx` passes `onTreat` through; `client/src/pages/Encounter.tsx` gives the encounter-modal chart `onTreat` only when the visit is in progress and `can('encounters','update') && can('dental_chart','write')`, closing the chart modal and opening `ProcedureDialog` with `initialTooth`. Tests: `ToothPanel.test.tsx` (*Treat* only with the prop and only on untreated conditions), `client/src/test/pages/Encounter.test.tsx` (*Treat* → dialog shows tooth 14, surface O, kind filling, caries ticked; save sends `dental.resolves_condition_ids`). (S010-3, FR-010)
- [X] T024 [US3] *Plan procedure* on one tooth (R14): `ToothPanel.tsx` action via `onPlan` (shown when given); `DentalChartSection.tsx` passes it when `allowPlan && can('treatment_plans','write')` and opens `PlanTeethDialog` with `[tooth]`. Tests in `DentalChartSection.test.tsx`: one tooth → dialog lists that tooth; hidden in the encounter modal and without write. (S011-4, FR-011)
- [X] T025 [US3] Tooth markers (R17): `client/src/components/dental/Odontogram.tsx` prop `markedTeeth?: ReadonlyMap<number, number>` → `data-marker="docs"` glyph at the lower-left offset (−0.6r, 0.6r) with the count in the tooth's tooltip, legend entry `dental.legend_docs` when any tooth is marked; `DentalChartSection.tsx` loads `toothCounts` when `can('documents','read')` and on the 013 documents-changed signal; `ToothPanel.tsx` renders `ToothDocumentsCard` first when the tooth is marked. Tests in `Odontogram.test.tsx` (marker drawn only on marked teeth, legend) and `DentalChartSection.test.tsx` (no request without documents read; upload signal refetches). (S012-12)
- [X] T026 [US3] Locale keys (`dental.set_status`, `dental.bulk_status_done`, `dental.treat`, `dental.plan_this_tooth`, `dental.legend_docs`, `dental.docs_count`) en + ar.

**Checkpoint**: US3 green.

---

## Phase 6: User Story 4 — Signed acceptance and archive with *Undo* (Priority: P2)

**Goal**: the signed form is filed from the Accept dialog and recorded on the plan; archive is immediate with
*Undo*; archived rows offer *Restore*.

**Independent Test**: spec US4.

- [X] T027 [US4] Server accept with document (R15): `treatment-plan.validator.ts` accept adds `uuidBody('acknowledgment_document_id', true)`; `treatment-plan.service.ts` `acceptPlan` — when present: method must be `signed` (422 `errors.acknowledgment_document_invalid`, field `acknowledgment_document_id`), the document is loaded through a document-module lookup honouring the caller's privacy (`documentService.findVisible(id, user)` or a repository call with `privacyWhere(viewerOf(user))`), same patient as the plan, `category = consent_form`, `archived_at = null`, else the same 422; stored in `updatePlanFields`; the plan DTO returns `acknowledgment_document_id`. Locale key en/ar. Tests in `server/tests/treatment-plans/lifecycle.test.ts`: signed + valid consent form → stored; verbal + document → 422; other patient's / archived / `xray` document → 422; accept without a document still works; the audit `update` diff shows the new field. (S011-2, FR-013)
- [X] T028 [US4] `client/src/components/treatment-plans/AcceptPlanDialog.tsx` (R15): method as `SegmentedControl` (Verbal / Signed); when Signed and `can('documents','upload')` a `FilePicker` (single file, the document accept list); confirm → if a file: `documentsApi.upload(FormData{ patient_id, category: 'consent_form', title: t('treatment_plan.acceptance_form_title', { number }) })` → keep the returned id → `treatmentPlansApi.accept(id, { acknowledgment_method: 'signed', acknowledgment_note, acknowledgment_document_id })`; upload failure → `Alert`, nothing accepted; accept refusal → `Alert` + the button reads *Retry*, which re-sends only the accept; needs `patientId` and `planNumber` props from `client/src/pages/TreatmentPlan.tsx`. `TreatmentPlan.tsx` shows *Signed form* in the acceptance details when `acknowledgment_document_id` and `can('documents','read')`, opening `DocumentViewer` by id (not found → `documents.not_available`). Tests in `client/src/test/pages/TreatmentPlan.test.tsx`: upload then accept with the id; upload failure → no accept call; accept failure then *Retry* → one upload, two accepts; no picker for a role without upload; *Signed form* link opens the viewer. (S011-2)
- [X] T029 [US4] Archive with *Undo* (R16): `client/src/components/documents/DocumentViewer.tsx` drops the inline confirmation (archive at once) and shows the toast `documents.archived_toast { name }` with action *Undo* (`duration: 10000`) → `restore` → refresh signal; `client/src/components/documents/PatientDocumentsSection.tsx` rows get *Archive* (not archived) and *Restore* (archived, when *Show archived* is on), both only when `canArchive(doc)`; a 409 on *Undo*/*Restore* shows the reason. Update the confirmation cases in `client/src/test/components/documents/DocumentViewer.test.tsx`; tests there and in `PatientDocumentsSection.test.tsx`: row archive → toast with *Undo* → restore called; *Restore* on an archived row; hidden for a non-uploader non-admin. (S012-8, S012-9, FR-014, FR-015)
- [X] T030 [US4] Locale keys (`treatment_plan.acceptance_form_title`, `treatment_plan.signed_form`, `treatment_plan.signed_file`, `treatment_plan.retry_accept`, `documents.archived_toast`, `documents.undo`, `documents.restore`, `documents.not_available`) en + ar.

**Checkpoint**: US4 green.

---

## Phase 7: User Story 5 — Set up a branch in a few steps (Priority: P3)

**Goal**: *Copy to…* for hours, edit a range with *Apply to every day with this range*, holiday date ranges, copy
holidays from another branch; availability updates at once.

**Independent Test**: spec US5.

- [X] T031 [US5] Server working hours (R1): refactor `working-hours.service.ts` `assertConsistent` into a pure `checkDay(ranges[])` over an in-memory day (end > start, break pair inside the range, no overlap; same keys/fields as today) used by create/update; `copyWorkingHours(branch_id, { from_day, to_days }, actor, meta)` — branch in organisation, source open rows (none → 422 `errors.hours_copy_empty_source`, field `from_day`), one transaction: delete target days' rows, create copies (`is_open: true`); SVC audit `delete` per removed and `create` per created row (description `copy:${from_day}`); returns the branch's full list. `updateWorkingHours(…, apply_to_matching)` — when true, find the branch's other rows identical to the **original** (start, end, break start, break end), build each affected day with the change applied, `checkDay` every day (422 `errors.hours_overlap` with `details.day_of_week`), update all in one transaction, SVC `update` audit per additional row (the middleware records the primary); response unchanged. Validator `validateCopyWorkingHours` (`from_day` int 0–6, `to_days` array 1–6 unique ints 0–6 not containing `from_day`) and `optionalBoolean('apply_to_matching')` on update; route `POST /copy` on `branchWorkingHoursRoutes` (`branches:write`); every working-hours write calls `invalidateAvailability(branch_id)`. Messages `messages.working_hours_copied` en/ar. Tests in `server/tests/modules/branch-settings.test.ts`: copy Sunday's two ranges to Mon–Thu (replacing Monday's old range) → 10 rows + audit counts; empty source → 422; `to_days` containing `from_day` → 400; apply 16:00–21:00 → 22:00 across five days; an apply that would overlap on one day → 422 and nothing changed; slots for tomorrow reflect a change immediately (cache cleared). auth-matrix + rbac (`branches:write`). (S006-1, S006-2, FR-017, FR-018, FR-021)
- [X] T032 [US5] Server holidays (R2): `holiday.service.ts` `createHolidayRange(branch_id, body, actor, meta)` — `end_date ≥ date` and ≤ 30 days after (422 `errors.holiday_range_invalid`, field `end_date`), existing dates in range → 409 `errors.holiday_range_clash` with `details: { dates }`, `createMany` in a transaction, SVC `create` per holiday (description `range`); `copyHolidays(branch_id, { source_branch_id }, actor, meta)` — both branches in the organisation (404), same branch → 422 `errors.holiday_copy_same_branch`, source rows with `date ≥ today` (organisation timezone) or `is_recurring`, skip target dates, create the rest, SVC `create` per holiday (description `copy:${source_branch_id}`) → `{ created, skipped }`; repository `findInRange`, `findDates(branch_id, dates)`, `findCopyable(branch_id, today)`, `createManyTx`; every holiday write (existing create/delete included) calls `invalidateAvailability`. Validators `validateHolidayRange` (name ≤ 100, date, end_date ISO, is_recurring?, notes ≤ 1000) and `validateCopyHolidays` (`uuidBody('source_branch_id')`); routes `POST /range` and `POST /copy` on `branchHolidayRoutes` (`branches:write`). Messages `messages.holidays_created`, `messages.holidays_copied` + the error keys en/ar. Tests in `server/tests/modules/branch-settings.test.ts`: 4-day range → 4 rows + 4 audit entries; clash → 409 with the date and nothing created; 32 days → 422; copy → upcoming + recurring copied, past one-off not, existing date skipped and reported; other organisation's branch → 404; same branch → 422; a new holiday blocks tomorrow's slots at once. auth-matrix + rbac. (S006-3, S006-4b, FR-019, FR-020, FR-021)
- [X] T033 [P] [US5] API `client/src/api/branches.ts`: `updateWorkingHours(id, patch & { apply_to_matching? })`, `copyWorkingHours(branchId, from_day, to_days)`, `createHolidayRange(branchId, body)`, `copyHolidays(branchId, source_branch_id)`.
- [X] T034 [US5] `client/src/pages/AdminBranchSettings.tsx` hours card: clicking a range pill opens an *Edit range* dialog (start, end, break start, break end; *Apply to every day with this range* `Checkbox` shown when another day has an identical range) → `updateWorkingHours`; each day with ranges gets *Copy to…* → dialog with `Chip`s for the other days, each showing its current ranges, → `copyWorkingHours`; toasts; list reload (or replace with the copy response). Tests in `client/src/test/pages/AdminBranchSettings.test.tsx`: edit a range posts PUT with `apply_to_matching` only when ticked; checkbox hidden when no other day matches; copy posts the chosen days; server field errors show in the dialog. (S006-1, S006-2)
- [X] T035 [US5] `AdminBranchSettings.tsx` holidays card: optional *To* date in the holiday dialog (with it → `createHolidayRange`; clash → field error on *To* naming the dates; *Save and add another* keeps working); *Copy holidays from…* (shown with ≥ 2 branches) → dialog with a branch `Select` of the other branches → `copyHolidays` → toast `branch_settings.holidays_copied { created, skipped }` + reload. Tests in `AdminBranchSettings.test.tsx`: range posts to `/range`; single date still posts to the old route; copy posts the source id and reports counts; hidden with one branch. (S006-3, S006-4b)
- [X] T036 [US5] Locale keys (`branch_settings.edit_range`, `branch_settings.apply_to_matching`, `branch_settings.copy_to`, `branch_settings.copy_to_hint`, `branch_settings.holiday_to`, `branch_settings.copy_holidays`, `branch_settings.copy_holidays_from`, `branch_settings.holidays_copied`, …) en + ar.

**Checkpoint**: US5 green.

---

## Phase 8: User Story 6 — Accounts without detours (Priority: P3)

**Goal**: sign in after a password reset; create a role from another role's permissions.

**Independent Test**: spec US6.

- [X] T037 [US6] Server reset session (R4): extract `openSession(user, ctx)` from `loginUser` in `server/src/modules/auth/auth.service.ts` (roles, effective permissions, scopes, `issuePair`, safe user + `cleanPreferences`) — `loginUser` behaviour unchanged; `resetPassword(token, newPassword, ctx, meta)` → consume token (400 as today), hash, update, revoke all refresh tokens, clear failures and lock, then for an active user `openSession` + `auditService.record` `update` (`entity_type: 'user'`, description `password_reset`, `changes: null`) and `login`; inactive → `update` audit only, returns `null`. `auth.controller.ts` returns the payload with `messages.password_reset_success`. Tests in `server/tests/auth/reset.test.ts`: active → payload with `token`, `refresh_token`, `user.permissions`; the new access token works; an older refresh token is revoked; the link cannot be reused; a locked account is unlocked and signed in; inactive → `data: null`; audit has `update` + `login` and no password in `changes`. (S005-3b, FR-022) (amended 2026-11-06, DOC-02: the test's `refresh_token` expectation is superseded by 026 - the body has none, a `clinic_rt` Set-Cookie is sent, and an MFA / chooser challenge is possible; see `server/tests/auth/reset.test.ts:85-86`.)
- [X] T038 [US6] Server role copy (R5): `role.validator.ts` `uuidBody('copy_from_role_id', true)`; `role.service.ts` `createRole` → when present, load the source in the organisation (404 `errors.role_not_found`) and pass its grants (`permission_id`, `scope`); `role.repository.ts` `create` with nested `role_permissions.create`; the response includes the permissions. Tests in `server/tests/modules/role.test.ts`: copy from Assistant → same resource/action/scope set; copy from the owner role → allowed, new role editable; source of another organisation → 404; without the field → no permissions (unchanged); the audit `create` snapshot lists the copied permissions. (S003-3b, FR-023)
- [X] T039 [P] [US6] API: `client/src/api/auth.ts` `resetPassword` returns `LoginResult | null`; `client/src/api/roles.ts` `create` accepts `copy_from_role_id`.
- [X] T040 [US6] `client/src/pages/ResetPassword.tsx`: result with a session → `login(result, result.user)` → navigate `/dashboard` with toast `auth.reset_signed_in`; `null` → today's redirect with the notice. `client/src/pages/AdminRoles.tsx` new-role dialog: *Copy permissions from* `Select` (empty default, the organisation's roles) → sent as `copy_from_role_id`; after create the new pill is selected and its matrix shows the copied grants. Tests in `client/src/test/pages/PasswordReset.test.tsx` (signed in → dashboard; null → sign-in notice) and `client/src/test/pages/AdminRoles.test.tsx` (field sent only when chosen). Locale keys en + ar. (S005-3b, S003-3b)

**Checkpoint**: all story tests green.

---

## Phase 9: Polish & cross-cutting

- [X] T041 Run the full server suite (`cd server; npx jest --runInBand --forceExit`, one run), then `npm run lint` and `npm run build`. Fix regressions.
- [X] T042 Run the full client suite (`cd client; npx vitest run`), `npm run lint` (warnings ≤ the 014 baseline) and `npm run build`. Gallery, tokens, locale parity and architecture guards green.
- [X] T043 Migration rehearsal on the dev DB: counts before/after equal (T001), both new columns NULL on existing rows, `prisma migrate diff` (migrations → schema against `clinic_system_shadow`, dev DB → schema) empty.
- [X] T044 Walk `specs/015-workflow-power-tools/quickstart.md` with Claude in Chrome (EN then AR) as the roles available; record each measured step count against its target; list what needs another role or device (touch) as a manual check.
- [X] T045 Coverage check: each of the 18 step IDs owned by 015 appears in a completed task and in at least one test or walk step (SC-001); every new route is in the auth-matrix `CONTRACT` and the rbac `ROUTES` (SC-005); no new `en` key without `ar` (SC-007).
- [X] T046 Docs: `phases.md` (Phase 6 "UI/UX polish" ⚠ note gains 015), `docs/status-report.md` (verified row, manual checks, limitations, feature log, §0 backlog without 015), `specs/README.md` 015 ✅ and the resume notes retired, `CLAUDE.md` structure (new components, routes, migration list, `invalidateAvailability`), the auto-memory note that the audit plan is complete.
- [X] T047 Commit in Conventional Commits groups, `git merge --no-ff 015-workflow-power-tools` into `master`, push `master` and `015-workflow-power-tools`.

---

## Dependencies & execution order

- **Setup (T001)** → **Foundational (T002–T005)**: T002 → T003 (server, sequential); T004, T005 in parallel. Blocks
  every story (T002 is needed by US1 T008 and US4 T027; T003 by US5; T004 by US3/US4 toasts; T005 by US1 T011).
- **US1 (T006–T014)**: server T006 → T007 → T008 (same service/repository files, sequential); T009 in parallel with
  the server tasks; T010 → T011 (booking dialog, then grid/page); T012 after T010; T013 after T010 (same dialog);
  T014 last.
- **US2 (T015–T018)**: T015 independent of US1 server tasks except the shared file (run after T008); T016 in
  parallel; T017 after T011 (CalendarGrid) and T016.
- **US3 (T019–T026)**: T019 and T020 independent (different modules); T021 in parallel; T022 → T024 → T025
  (DentalChartSection); T023 after T022 (ToothPanel, DentalChartSection, Encounter).
- **US4 (T027–T030)**: T027 → T028; T029 independent of T027/T028.
- **US5 (T031–T036)**: T031 and T032 independent (different modules) after T003; T033 in parallel; T034 → T035 (same
  page).
- **US6 (T037–T040)**: T037 and T038 independent; T039 in parallel; T040 after both.
- **Polish (T041–T047)**: after every story.

## Parallel examples

- Phase 2: T004 and T005 alongside T002 → T003.
- US3: T019 (dental module) with T020 (document module) and T021 (client API).
- US5 + US6 server: T031, T032, T037, T038 touch four different modules and can run side by side (one Jest run at a
  time).

## Implementation strategy

1. **MVP**: Phases 1–4 (foundation, US1, US2) — the daily front-desk savings and the reschedule fix.
2. **Increment 2**: US3, US4 (clinical and compliance).
3. **Increment 3**: US5, US6, then Polish and merge.

Each story's checkpoint runs its own tests; the full suites run in Polish, one server run at a time.
