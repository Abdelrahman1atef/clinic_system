---
description: "Task list for 014 workflow shortcuts"
---

# Tasks: Workflow Shortcuts

**Input**: Design documents in `specs/014-workflow-shortcuts/`: plan.md, spec.md, research.md (R1–R16),
data-model.md, contracts/endpoints.md, contracts/ui.md and quickstart.md. Step IDs are defined in
`docs/audits/2026-09-27-step-audit.md`.

**Tests**: required (constitution IX). Each story's tests describe its acceptance scenarios; write them first and see
them fail. Existing tests that exercise a control this feature replaces (Select → choice buttons) are updated in the
same task.

**Organization**: by the spec's user stories (US1–US6). The step ID(s) follow each task in brackets.

**Constraints**:
- Run one server Jest run at a time (`npx jest --runInBand --forceExit`); stop the API dev server before
  `prisma generate` (Windows EPERM).
- All UI text through `t()` with keys in `client/public/locales/en/translation.json` **and** `…/ar/…`.
- Only `components/ui` primitives and token classes; no raw `<input>`/`<button>` outside the kit.
- Every shortcut is gated by the grant of the action it replaces (FR-043) and calls the existing endpoint.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: Setup

- [X] T001 Record the dev-DB baseline for the migration rehearsal (`SELECT count(*) FROM users`) in the scratchpad, and confirm Postgres (5433) and Redis are up.

---

## Phase 2: Foundational (blocking prerequisites)

**Purpose**: preferences (MVP v1.6, R4/R5), the kit primitives (R1, R14 `FileTrigger`), field focus (R8) and the
two helpers (R12, R15). Every story depends on this phase.

- [X] T002 Migration: add `preferences Json @default("{}")` to `model User` in `server/prisma/schema.prisma`; hand-write `server/prisma/migrations/<ts>_user_preferences/migration.sql` (`ALTER TABLE "users" ADD COLUMN "preferences" JSONB NOT NULL DEFAULT '{}';`, CRLF like the others); apply with `npm run prisma:deploy` on dev and run `prisma generate`; confirm `prisma migrate diff` against the shadow DB is empty. (FR-045)
- [X] T003 [P] Create `server/src/modules/user/user.constants.ts`: `PREFERENCE_VALUES = { last_booking_source: Object.values($Enums.AppointmentSource), tooth_label_mode: ['universal','fdi','palmer'], chart_work_view: ['existing','planned','both'] } as const`, the `Preferences` type, and `cleanPreferences(raw: unknown): Preferences` (keeps only known keys with allowed values; non-objects → `{}`). Unit test in `server/tests/users/preferences.test.ts` (describe "cleanPreferences"). (R4)
- [X] T004 Server routes for `/users/me/preferences` (R4, contracts/endpoints.md):
  - `user.validator.ts` `validatePreferences`: body must be a non-empty plain object (`validation.required`, field `preferences`); every key in `PREFERENCE_VALUES` and every value `null` or allowed (`validation.invalid_value`, field = key).
  - `user.repository.ts` `findPreferences(id)` / `setPreferences(id, json)` (select only `preferences`; `USER_PUBLIC_SELECT` unchanged).
  - `user.service.ts` `getPreferences(actor)` → `cleanPreferences`; `updatePreferences(actor, patch, ctx)` → merge (null removes), write, return cleaned; when at least one key changed, `auditService.record({ action: 'update', entity_type: 'user', entity_id: actor.id, organization_id, branch_id, user_id: actor.id, description: auditService.describe('update','user',actor.id), changes: { 'preferences.<key>': { before, after } }, ip_address, user_agent })`.
  - `user.controller.ts` `getMyPreferences`, `updateMyPreferences` via `successResponse`.
  - `user.routes.ts`: `router.get('/me/preferences', …)` and `router.patch('/me/preferences', validatePreferences, validateRequest, …)` **before** the `/:id` routes, no `requirePermission`.
  - Tests in `server/tests/users/preferences.test.ts`: GET `{}` for a new user; PATCH sets and returns cleaned; `null` removes; unknown key and bad value → 400 with the key as field; empty body → 400; a stored junk key is dropped on read; one audit entry with the per-key diff and none for a no-op; every system role may use it; user A's PATCH never touches user B; `GET /users/:id` (admin) has no `preferences`.
  - Add both routes to `CONTRACT` in `server/tests/architecture/auth-matrix.test.ts` (401 without a token). (FR-045)
- [X] T005 Login payload: in `server/src/modules/auth/auth.service.ts` return `user.preferences = cleanPreferences(user.preferences)`. Test in `server/tests/users/preferences.test.ts`: login after a PATCH carries the value. (R4)
- [X] T006 [P] Client API: `client/src/api/users.ts` gains `getMyPreferences()` and `updateMyPreferences(patch)`; `AuthUser` in `client/src/api/auth.ts` gains `preferences?: Preferences` with the `Preferences` type (keys and unions per data-model.md); add `preferences: {}` to the user fixtures in `client/src/test/mocks/api.ts`. (R5)
- [X] T007 Client store `client/src/preferences/store.ts` (R5): defaults `{ last_booking_source: 'walk_in', tooth_label_mode: 'universal', chart_work_view: 'both' }`; `hydratePreferences(prefs | null)` (keeps only allowed values, like the server); `getPreference(key)`; `usePreference(key)` (`useSyncExternalStore`); `setPreference(key, value)` → memory + subscribers now, patch `localStorage.user.preferences`, and a coalesced (300 ms) `usersApi.updateMyPreferences` whose failure is swallowed; `migrateLegacyPreferences()` moves `dental.labelMode` / `dental.workView` into the account when the account lacks them and always removes the old keys; `resetPreferences()`. Tests `client/src/test/preferences/store.test.ts`: defaults, hydrate, set → one PATCH for two quick sets, failure keeps the value, migration (copies once, removes keys, never overwrites an account value). (FR-046, FR-047)
- [X] T008 Wire the store: `client/src/context/AuthContext.tsx` hydrates on login (from the payload) and on restore (stored user, then `getMyPreferences()` refresh), runs `migrateLegacyPreferences()` after hydrating, and resets on logout/session expiry. Rewrite `client/src/hooks/useToothLabelMode.ts` over `usePreference('tooth_label_mode')` / `setPreference` (same exports). `client/src/components/dental/DentalChartSection.tsx` work view over `usePreference('chart_work_view')`. Update 013 tests that seeded `localStorage['dental.labelMode']` (`test/components/documents/TeethPicker.test.tsx`, `test/pages/PatientProfile.test.tsx` B012-6 case, dental tests) to use `hydratePreferences`; reset the store in `client/src/test/setup.ts` `afterEach`. Add a test: changing the notation in the chart updates an open procedure dialog's tooth labels. (FR-046)
- [X] T009 [P] Kit `client/src/components/ui/SegmentedControl.tsx` per contracts/ui.md (radiogroup, roving tab stop, Arrow/Home/End with RTL mirroring, `allowDeselect`, `wrap`, `disabled`, FormField label/hint/error with `aria-invalid`). Tests `client/src/test/ui/SegmentedControl.test.tsx`: click selects, keyboard moves+selects, RTL ArrowRight goes back, deselect, disabled, error text linked. (R1, FR-001)
- [X] T010 [P] Kit `client/src/components/ui/Chip.tsx` (toggle with `aria-pressed`, or action chip). Tests `client/src/test/ui/Chip.test.tsx`. (R1)
- [X] T011 [P] Kit `client/src/components/ui/FileTrigger.tsx` (Button + hidden `<input type="file">`, `accept`, `multiple`, `onFiles(File[])`, resets the input so the same file can be picked twice). Tests `client/src/test/ui/FileTrigger.test.tsx` (user.upload on the hidden input calls `onFiles`). (R14)
- [X] T012 Export the three from `client/src/components/ui/index.ts` and add gallery entries in `client/src/pages/dev/Gallery.tsx` (en + ar); the gallery, tokens and architecture guards stay green. (FR-001)
- [X] T013 [P] `client/src/hooks/useFieldErrors.ts`: after errors with at least one field, focus and `scrollIntoView({ block: 'center' })` the first `[aria-invalid="true"]` in the top-most open dialog, else `main` (R8). Make sure `Input`, `Select`, `Textarea`, `Checkbox` set `aria-invalid` when given an `error`. Tests `client/src/test/hooks/useFieldErrors.test.tsx`: two field errors → the first in DOM order has focus; inside a dialog the dialog's field wins. (S001-1)
- [X] T014 [P] Helpers: `client/src/utils/date.ts` `addMonths(date, n)` (clamps to month end); new `client/src/utils/series.ts` `nextInSeries(value)`. Tests in `client/src/test/utils/date.test.ts` (31 Jan + 1 → 28 Feb 2027, 29 Feb 2028 leap, +6 over a year end) and `client/src/test/utils/series.test.ts` (`Chair 9`→`Chair 10`, `R-09`→`R-10`, `007`→`008`, `A`→`''`, `Room 2B`→`Room 3B`). (R12, R15)

**Checkpoint**: server preferences tests green; client store, kit and helper tests green.

---

## Phase 3: User Story 1 — One place to start (P1) 🎯 MVP

**Goal**: any patient from any page in 2 steps; profile sections one click away; register-and-book flows.
**Independent test**: quickstart rows 1–4.

- [X] T015 [P] [US1] Tests `client/src/test/layout/HeaderPatientSearch.test.tsx`: hidden without `patients:read`; no request under 2 chars; debounced request; results show name/number/phone; ↓ + Enter navigates to the profile and clears; Escape closes; a slower earlier response never replaces a newer one; "No patients found". (S002-1, S008-4)
- [X] T016 [US1] Create `client/src/layout/HeaderPatientSearch.tsx` (R2) and place it in `client/src/layout/TopHeader.tsx` at the start side; locale keys `header_search.*` in en/ar. (S002-1, S008-4)
- [X] T017 [US1] `client/src/components/patients/ProfileSectionBar.tsx` + `client/src/pages/PatientProfile.tsx`: section ids (`overview`, `timeline`, `plans`, `chart`, `documents`) with `scroll-mt-*`, the sticky bar listing only visible sections, active entry by IntersectionObserver (guarded when unavailable in jsdom); *Last visit* into the info card; billing placeholders to a card at the end. Tests in `client/src/test/pages/PatientProfile.test.tsx`: bar entries per permission; clicking *Documents* calls `scrollIntoView` on the documents section; the first content row is not the billing stats. (S008-9)
- [X] T018 [P] [US1] `client/src/pages/Dashboard.tsx`: *New patient* action (`can('patients','create')`) → `/patients/new`. Test `client/src/test/pages/Dashboard.test.tsx` (shown for receptionist, hidden for doctor). (S002-3)
- [X] T019 [US1] `client/src/pages/AddPatient.tsx` + `client/src/components/patients/PatientForm.tsx` (`secondaryAction` prop): *Register and book* (`can('appointments','create')`) creates then navigates to `/appointments` with `{ bookPatient }`; each duplicate match gets *Book for this patient* (same state, same tab; the `target="_blank"` link stays for viewing). Tests in `client/src/test/pages/AddPatient.test.tsx`: both navigations with the right state; neither shown without the grant; *Book for this patient* registers nothing. (S008-1, S008-3)

**Checkpoint**: US1 tests green; header search works on every page.

---

## Phase 4: User Story 2 — One click for short choices (P1)

**Goal**: 2–7 option choices are one click; tooth status saves on click. **Independent test**: quickstart rows 5–6.

- [X] T020 [P] [US2] Gender in `client/src/components/patients/PatientForm.tsx` → `SegmentedControl` (Male/Female/Other, `allowDeselect`, none preselected; `null` sends no gender on create and clears on edit as today). Update `AddPatient`/`EditPatient` tests to click the buttons. (S001-2)
- [X] T021 [P] [US2] `client/src/pages/AdminRoles.tsx`: role `Select` → `SegmentedControl wrap` pills; the 013 unsaved marker becomes a dot + the same accessible-name suffix. Update `client/src/test/pages/AdminRoles.test.tsx` (switching roles keeps edits, via pills). (S003-2)
- [X] T022 [P] [US2] Timeline type filter in `client/src/pages/PatientProfile.tsx` → `SegmentedControl wrap` (*All* + types). Update the timeline test in `client/src/test/pages/PatientProfile.test.tsx`. (S008-7)
- [X] T023 [P] [US2] Severity in `client/src/components/dental/ConditionDialog.tsx` → `SegmentedControl` (default mild). Update `client/src/test/components/dental/ConditionDialog.test.tsx`. (S010-1)
- [X] T024 [US2] Tooth status in `client/src/components/dental/ToothPanel.tsx` → `SegmentedControl` that saves on click (R10): one request in flight, toast `dental.tooth_panel.status_saved` ({{tooth}}, {{status}}), refusal restores the previous status and shows the reason; notes keep a *Save notes* button; readers see it disabled. Tests in `client/src/test/components/dental/ToothPanel.test.tsx`: click saves `{ status }` once (double click → one call), toast text, refusal restores, reader disabled; a `DentalChartSection` test: the tooth stays selected after the save. (S010-2a)
- [X] T025 [P] [US2] Category in `client/src/components/documents/DocumentUploadDialog.tsx` and `DocumentEditDialog.tsx` → `SegmentedControl wrap`; the teeth picker still shows only for X-ray/photo. Update the documents dialog tests. (S012-1)
- [X] T026 [P] [US2] `client/src/pages/Encounters.tsx`: `Chip`s *Today* and *In progress* driving `from/to` = `localToday()` and `status=in_progress`; both on at first for `isProvider`. Tests in `client/src/test/pages/Encounters.test.tsx`: provider's first request has `status=in_progress` and today's range; owner's has neither; toggling off widens the list. (S009-8)
- [X] T027 [P] [US2] `client/src/pages/PatientsList.tsx`: gender and status apply on change (text and tags still on *Search*). Test in `client/src/test/pages/PatientsList.test.tsx`: changing status refetches without *Search*. (S008-8)

**Checkpoint**: US2 tests green; `SegmentedControl` used in every listed place.

---

## Phase 5: User Story 3 — Right defaults from context (P2)

**Goal**: presets from context. **Independent test**: quickstart rows 7–9.

- [X] T028 [P] [US3] `client/src/pages/AdminUsers.tsx` create form: *Provider* → kit `Toggle`; ticking the `doctor` role turns it on unless toggled by hand; unticking leaves it. Test in `client/src/test/pages/AdminUsers.test.tsx`: tick Doctor → payload `is_provider: true`; hand-off stays off. (S003-1)
- [X] T029 [P] [US3] `client/src/pages/AdminRoles.tsx` new-role dialog: slug follows `slugify(name)` until the slug is edited (helper in `client/src/utils/series.ts` or a local util with a test: `Lab Tech` → `lab_tech`, `Café 2` → `cafe_2`, Arabic → `''`). Test in `AdminRoles.test.tsx`. (S003-3a)
- [X] T030 [US3] `client/src/components/appointments/BookAppointmentDialog.tsx` (R9): `initial.type?`/`source?`; open-reset also resets type/priority/source/complaint; returning = `last_visit_date` or (when empty/absent) a completed appointment in `patientsApi.appointments(id, { take: 50 })`; type preset Follow-up/New unless the user changed it; source preset from `usePreference('last_booking_source')`; after a successful booking `setPreference('last_booking_source', source)`. `client/src/pages/Appointments.tsx` `BookingRequest` gains `type?`; `client/src/pages/Encounter.tsx` *Book follow-up* passes `type: 'follow_up'`. Tests in `client/src/test/components/appointments/BookAppointmentDialog.test.tsx`: returning → Follow-up; new patient → New; caller type wins; remembered source preselected; booking saves the source preference; switching patient re-presets unless touched. (S007-1a)
- [X] T031 [US3] `client/src/components/encounters/DiagnosisDialog.tsx`: `hasPrimary` prop; type = 2-option `SegmentedControl`; new diagnosis starts `primary` when `!hasPrimary`. `client/src/pages/Encounter.tsx` passes whether an active primary exists. Tests in `client/src/test/components/encounters/DiagnosisDialog.test.tsx` (or the Encounter page test). (S009-3)
- [X] T032 [P] [US3] `client/src/components/documents/DocumentUploadDialog.tsx`: without `encounterId`, preselect the only non-cancelled `in_progress` visit dated `localToday()`; none or several → *No visit*. Tests in the upload dialog test file. (S012-2)
- [X] T033 [P] [US3] `client/src/components/treatment-plans/PlanTeethDialog.tsx`: exactly one draft plan → preselect it, load it, preselect its last phase by `sort_order` (NEW if none); 0 or ≥ 2 → NEW. Tests in `client/src/test/components/treatment-plans/PlanTeethDialog.test.tsx`. (S011-5)

**Checkpoint**: US3 tests green.

---

## Phase 6: User Story 4 — Context carried between screens (P2)

**Goal**: no retyping. **Independent test**: quickstart rows 10–12.

- [X] T034 [P] [US4] Sign-in pages (R7): `autoComplete` on `client/src/pages/Login.tsx` (username, current-password), `ForgotPassword.tsx` (username), `ResetPassword.tsx` (new-password ×2); *Forgot your password?* passes `state: { email }`; ForgotPassword initialises from it; ResetPassword shows *Request a new link* (→ `/forgot-password`) in the invalid-link alert and under a refused-token banner. Tests in `client/src/test/pages/Login.test.tsx` and `PasswordReset.test.tsx`. (S005-1, S005-3a, S005-4)
- [X] T035 [US4] Session return (R6): `client/src/context/AuthContext.tsx` stores `sessionStorage` `auth.returnTo` and `auth.lastEmail` on `auth:session-expired` (in-app, non-auth paths only) and clears them on explicit logout; `client/src/App.tsx` `ProtectedRoute` passes `state={{ from: location }}`; `Login.tsx` pre-fills the email and after sign-in navigates (`replace`) to `returnTo ?? state.from ?? '/dashboard'`, then removes the keys. Tests: expiry on `/patients/p1` → login → back on `/patients/p1` with the email pre-filled; explicit logout → no pre-fill, dashboard. (S005-2)
- [X] T036 [P] [US4] Follow-up chips in `client/src/pages/Encounter.tsx` (+1 week, +2 weeks, +1 month, +6 months from `localToday()`, via `addDays`/`addMonths`) under the date input; they mark follow-up dirty like typing. Test in `client/src/test/pages/Encounter.test.tsx`. (S009-7)
- [X] T037 [US4] Extract `client/src/components/appointments/WaitlistEntryDialog.tsx` from `client/src/pages/Waitlist.tsx` (same fields and submit; `initial?: { patient, provider_id, preferred_date }`); the Waitlist page uses it; its tests stay green. (S007-7)
- [X] T038 [US4] `BookAppointmentDialog` `onAddToWaitlist?(prefill)`: *Add to waitlist* in the no-slots and holiday states and in the footer once a patient is chosen (`can('appointments','create')`); `client/src/pages/Appointments.tsx` closes the booking and opens `WaitlistEntryDialog` pre-filled, toasts on save. Tests in `client/src/test/pages/Appointments.test.tsx`: no slots → *Add to waitlist* → dialog shows patient, doctor and date → save posts them. (S007-7)
- [X] T039 [P] [US4] Server: `server/src/modules/appointment/appointment.repository.ts` patient select adds `allergies`, `chronic_conditions`, `current_medications`. Test in `server/tests/appointments/` (list and detail payloads carry them). (S008-5)
- [X] T040 [US4] Client: `client/src/api/appointments.ts` patient type gains the three lists; `client/src/components/appointments/AppointmentDialog.tsx` shows the patient number, compact alerts and *Open profile* (`can('patients','read')`). Tests in `client/src/test/components/appointments/AppointmentDialog.test.tsx`. (S008-5)

**Checkpoint**: US4 tests green (server appointment test + client).

---

## Phase 7: User Story 5 — Act on the row (P2)

**Goal**: actions where the item is. **Independent test**: quickstart rows 13–16.

- [X] T041 [US5] Check in on blocks: `client/src/components/appointments/CalendarGrid.tsx` `canCheckIn?`/`onCheckIn?` (block = container with the open Button + a *Check in* Button, no nesting); `client/src/pages/Appointments.tsx` allows today + scheduled/confirmed + `can('appointments','update')` (+ own blocks for own scope), pending ids, toast, reload, server reason on refusal. Tests in `client/src/test/pages/Appointments.test.tsx` and `…/components/appointments/CalendarGrid.test.tsx`: shown only on today's eligible blocks; one click → one `checkIn` call; not shown for an assistant. (S007-4)
- [X] T042 [US5] Record planned items: `client/src/components/treatment-plans/EncounterPlansCard.tsx` (`patientId`, `canRecord`, `onRecord`, `version`; loads `listForPatient(patientId, { linkable: true })` when `canRecord`; open items with *Record*); `client/src/components/encounters/ProcedureDialog.tsx` `initialPlannedItem` → `pickPlannedItem` on open for a new procedure; `client/src/pages/Encounter.tsx` wires them (`canRecord` = open visit + `encounters:update` + `treatment_plans:write`) and bumps `plansVersion` after saves. Tests: *Record* opens the dialog pre-filled with name/price/tooth and the link; saving sends `planned_procedure_id`; hidden for an assistant. (S011-3)
- [X] T043 [US5] Document rows: move the download helper to `client/src/components/documents/documents.ts` `downloadDocument(doc)` (viewer uses it); `client/src/components/documents/PatientDocumentsSection.tsx` actions column with *Download* and *Edit* (viewer's edit rule; opens `DocumentEditDialog`), clicks don't open the viewer. Tests in `client/src/test/components/documents/PatientDocumentsSection.test.tsx`. (S012-4, S012-7)
- [X] T044 [US5] Viewer navigation: `client/src/components/documents/DocumentViewer.tsx` `siblings?`/`onNavigate?` with *Previous*/*Next* and ←/→ (mirrored in RTL; ignored in inputs or while editing); `PatientDocumentsSection` passes the current page's ids. Tests in `client/src/test/components/documents/DocumentViewer.test.tsx`: next/prev, disabled at the ends, arrow keys, RTL mirroring. (S012-5)
- [X] T045 [US5] Direct picker: `DocumentUploadDialog` `initialFiles?` (added through `addFiles` after the open reset); `client/src/pages/PatientProfile.tsx` quick action *Upload document* (`FileTrigger`, `can('documents','upload')`) → dialog with the files. Tests: picking files in the quick action opens the dialog with them listed. (S012-1)
- [X] T046 [US5] `client/src/components/documents/ToothDocumentsCard.tsx`: list first, then a `FileTrigger` upload (dialog gets the files, `defaultCategory="xray"`, the tooth); `EncounterDocumentsCard.tsx` upload via `FileTrigger`. Update their tests. (S012-13)
- [X] T047 [P] [US5] `client/src/components/documents/TeethPicker.tsx`: Shift+click adds every tooth between the last clicked and this one in display order (row by row); never removes. Tests in `client/src/test/components/documents/TeethPicker.test.tsx`: 13 then Shift+15 → 13,14,15; Shift without a previous click → just that tooth. (S012-1)
- [X] T048 [US5] `client/src/pages/Encounter.tsx`: sticky header bar; *Complete visit* (provider, open visit, confirm modal unchanged) and *Attach document* (`FileTrigger`, `can('documents','upload')`, visit not cancelled → the visit's upload dialog with the files) in the header; the Actions card keeps Cancel/Reopen/New plan. Update `client/src/test/pages/Encounter.test.tsx` (Complete from the header still flushes notes). (S009-5, S012-10)
- [X] T049 [P] [US5] `client/src/components/dental/DentalChartSection.tsx`: after a region filter selects more than one tooth, scroll the `SelectionCard` into view (`block: 'nearest'`, `behavior` auto under reduced motion). Test with a mocked `scrollIntoView`. (S010-4)
- [X] T050 [US5] `client/src/pages/AdminBranchSettings.tsx`: branch rows select the managed branch (click or Enter/Space, `aria-selected`, *Managing* badge); remove the selector card; Rooms / Working hours / Holidays titles name the branch. Update `client/src/test/pages/AdminBranchSettings.test.tsx` (switching now by row). (S006-6)

**Checkpoint**: US5 tests green.

---

## Phase 8: User Story 6 — Enter a series once (P3)

**Goal**: series without reopening dialogs. **Independent test**: quickstart rows 17–19.

- [X] T051 [US6] `client/src/pages/AdminBranchSettings.tsx`: room dialog (create) *Save and add another* → stays open with `nextInSeries(name)`/`nextInSeries(code)`, other fields kept, focus on name; holiday dialog *Save and add another* → stays open cleared, *Repeats yearly* kept. Tests: Chair 1 → form shows Chair 2 / next code; a failed save keeps values and errors. (S006-5, S006-4a)
- [X] T052 [US6] `ProcedureDialog` (create) *Save and add another*: `onSaved(saved, { again: true })`; `Encounter.tsx` upserts the row and keeps the dialog open with a fresh draft (`resetKey`). Tests in the Encounter page test: two procedures without reopening; the table shows both. (S009-4)
- [X] T053 [US6] `client/src/components/treatment-plans/PlannedProcedureDialog.tsx` (create) *Save and add another*; `client/src/pages/TreatmentPlan.tsx` reloads and keeps the dialog open. Tests in `client/src/test/pages/TreatmentPlan.test.tsx`. (S011-1)
- [X] T054 [US6] `client/src/components/treatment-plans/PlanFormDialog.tsx` create → `addPhase(plan.id, { name: t('treatment_plan.default_phase_name', { n: 1 }) })` before navigating (warning toast if it fails, still navigates); `client/src/pages/TreatmentPlan.tsx` inline *Add phase* row (`Input` + *Add*, Enter submits) when phases can be added. Tests: create posts the plan then the phase; inline add posts the typed name. (S011-1)
- [X] T055 [US6] `client/src/components/appointments/ProviderScheduleDialog.tsx` (R15): load `branchesApi.listWorkingHours(user.branch_id)`; closed days show *Closed* without *Add*; *Add* starts from the day's first branch range (fallback 09:00–13:00); *Copy to other open days* on a day with ranges → inline chooser (other open days, all preselected) → *Apply* replaces them in the form; nothing saved until *Save*; branch-hours failure falls back to today's behaviour. Tests in `client/src/test/components/appointments/ProviderScheduleDialog.test.tsx`: copy Sunday's two ranges to Mon–Thu → one PUT with 10 entries. (S007-9)

**Checkpoint**: all story tests green.

---

## Phase 9: Polish & cross-cutting

- [ ] T056 Run the full server suite (`cd server; npx jest --runInBand --forceExit`, one run), then `npm run lint` and `npm run build`. Fix regressions.
- [ ] T057 Run the full client suite (`cd client; npx vitest run`), `npm run lint` (warnings ≤ the 013 baseline of 27) and `npm run build`. Gallery, tokens, locale parity and architecture guards green.
- [ ] T058 Migration rehearsal on the dev DB: users count before/after equal (T001), `preferences` never NULL, `prisma migrate diff` (migrations → schema against `clinic_system_shadow`, dev DB → schema) empty.
- [ ] T059 Walk `specs/014-workflow-shortcuts/quickstart.md` with Claude in Chrome (EN then AR) as the roles available; record each measured step count against its target; list what needs another role as a manual check.
- [ ] T060 Coverage check: each of the 43 step IDs owned by 014 appears in a completed task and in at least one test or walk step (SC-001); no new `en` key without `ar`.
- [ ] T061 Docs: `phases.md` (Phase 6 "UI/UX polish" ⚠ note gains 014), `docs/status-report.md` (verified row, manual checks M23, limitations, feature log, §0 backlog), `specs/README.md` 014 ✅, `CLAUDE.md` structure (kit primitives, `preferences/`, `utils/series.ts`, new components, migration list, the `/users/me/preferences` route).
- [ ] T062 Commit in Conventional Commits groups, `git merge --no-ff 014-workflow-shortcuts` into `master`, push `master` and `014-workflow-shortcuts`.

---

## Dependencies & execution order

- **Setup (T001)** → **Foundational (T002–T014)**: T002 → T003 → T004 → T005 (server, sequential files); T006 → T007 → T008; T009, T010, T011 in parallel → T012; T013 and T014 independent. Blocks every story.
- **US1 (T015–T019)** and **US2 (T020–T027)**: independent of each other after Phase 2. T016 after T015.
- **US3 (T028–T033)**: T030 needs T007 (source preference). T032 touches the upload dialog also changed by T025 — run after T025.
- **US4 (T034–T040)**: T035 after T034 (same pages). T038 after T037. T040 after T039.
- **US5 (T041–T050)**: T044 after T043 (same section); T045 and T046 after T025/T032 (upload dialog); T048 after T036 (Encounter page) and T042.
- **US6 (T051–T055)**: T051 after T050 (same page); T052 after T042/T048 (Encounter, ProcedureDialog); T053/T054 share `TreatmentPlan.tsx` — sequential.
- **Polish (T056–T062)**: after every story.

## Parallel examples

- Phase 2: T003, T006, T009, T010, T011, T013, T014 in parallel; then T004 → T005, T007 → T008, T012.
- US2: T020, T021, T022, T023, T025, T026, T027 in parallel; T024 alone (ToothPanel + chart test).
- US5: T047 and T049 in parallel with T041; the documents chain T043 → T044 → T045 → T046.

## Implementation strategy

1. **MVP**: Phases 1–4 (foundation, US1, US2) — the two patterns the audit ranks first.
2. **Increment 2**: US3, US4, US5.
3. **Increment 3**: US6, then Polish and merge.

Each story's checkpoint runs its own tests; the full suites run in Polish, one server run at a time.
